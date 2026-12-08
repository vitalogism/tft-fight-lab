/**
 * Client-side board detector. Everything runs on a canvas in the page: no upload, no model.
 *
 *   1. A four-corner quad places the 8x7 `even_r` hex lattice on the frame (projective warp).
 *   2. Each hex is sampled into a `size x size` RGB patch and compared, by normalised
 *      cosine similarity, against the champion portrait vectors in `template_bank.json`.
 *   3. Occupied hexes are those whose best match stands clear of the frame's own
 *      background level; stars come from an HSV bronze / silver / gold badge vote and
 *      items from the three slots under the portrait.
 *
 * Portrait matching is dependable on planner / overlay screenshots, where units are drawn
 * as icons. On raw in-game frames the units are 3D models, so results are a starting
 * draft: every detection carries a confidence and its runner-up candidates.
 */

import type { Star, TemplateBank } from "../engine/types";
import { ARENA_HEXES, BOARD_H, BOARD_W, SQ3, type Team } from "../lib/hex";

export interface Point {
  x: number;
  y: number;
}

/** Corners in normalised image coordinates: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];

/** Standard 16:9 in-game camera: the arena is a trapezoid, far rows narrower. */
export const INGAME_QUAD: Quad = [
  { x: 0.29, y: 0.121 },
  { x: 0.682, y: 0.121 },
  { x: 0.742, y: 0.654 },
  { x: 0.23, y: 0.654 },
];

/**
 * Flat planner / team-builder layouts: a straight-on grid of regular hexes, centred, sized
 * to the frame's aspect ratio (width / height).
 */
export function flatQuad(aspect: number): Quad {
  const boardAspect = BOARD_W / BOARD_H;
  let h = 0.84;
  let w = (h * boardAspect) / aspect;
  if (w > 0.92) {
    w = 0.92;
    h = (w * aspect) / boardAspect;
  }
  const x0 = (1 - w) / 2;
  const y0 = (1 - h) / 2;
  return [
    { x: x0, y: y0 },
    { x: x0 + w, y: y0 },
    { x: x0 + w, y: y0 + h },
    { x: x0, y: y0 + h },
  ];
}

export interface Candidate {
  championId: number;
  name: string;
  score: number;
}

export interface Detection {
  team: Team;
  slot: number;
  row: number;
  col: number;
  championId: number;
  name: string;
  /** 0..1, how far the match stands above this frame's background. */
  confidence: number;
  score: number;
  star: Star;
  starKnown: boolean;
  items: number[];
  alternatives: Candidate[];
}

export interface HexReading {
  team: Team;
  slot: number;
  row: number;
  col: number;
  centre: Point;
  best: Candidate[];
  star: Star;
  starKnown: boolean;
  items: number[];
}

export interface DetectionResult {
  readings: HexReading[];
  /** Background level of this frame: median and spread of the per-hex best scores. */
  median: number;
  spread: number;
}

export type DetectScope = "both" | "mine" | "theirs";

/* ------------------------------------------------------------------ geometry */

type Warp = (u: number, v: number) => Point;

/** Projective map from the unit square onto the quad (Heckbert's square-to-quad). */
export function quadWarp(quad: Quad): Warp {
  const [p0, p1, p2, p3] = quad;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  const denom = dx1 * dy2 - dy1 * dx2;
  let g = 0;
  let h = 0;
  if (Math.abs(denom) > 1e-12 && (Math.abs(sx) > 1e-12 || Math.abs(sy) > 1e-12)) {
    g = (sx * dy2 - dx2 * sy) / denom;
    h = (dx1 * sy - sx * dy1) / denom;
  }
  const a = p1.x - p0.x + g * p1.x;
  const b = p3.x - p0.x + h * p3.x;
  const d = p1.y - p0.y + g * p1.y;
  const e = p3.y - p0.y + h * p3.y;
  return (u, v) => {
    const w = g * u + h * v + 1;
    return { x: (a * u + b * v + p0.x) / w, y: (d * u + e * v + p0.y) / w };
  };
}

export interface HexFootprint {
  centre: Point;
  /** Corner to corner width and row pitch of the hex at this spot, normalised units. */
  width: number;
  height: number;
  outline: Point[];
}

export function hexFootprints(quad: Quad): HexFootprint[] {
  const warp = quadWarp(quad);
  const at = (x: number, y: number) => warp(x / BOARD_W, y / BOARD_H);
  return ARENA_HEXES.map((hex) => {
    const centre = at(hex.x, hex.y);
    const left = at(hex.x - SQ3 / 2, hex.y);
    const right = at(hex.x + SQ3 / 2, hex.y);
    const top = at(hex.x, hex.y - 1);
    const bottom = at(hex.x, hex.y + 1);
    const outline: Point[] = [];
    for (let i = 0; i < 6; i++) {
      const angle = (Math.PI / 180) * (60 * i - 90);
      outline.push(at(hex.x + Math.cos(angle) * 0.94, hex.y + Math.sin(angle) * 0.94));
    }
    return {
      centre,
      width: Math.hypot(right.x - left.x, right.y - left.y),
      height: Math.hypot(bottom.x - top.x, bottom.y - top.y),
      outline,
    };
  });
}

export function shiftQuad(quad: Quad, dx: number, dy: number, scale: number): Quad {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
  return quad.map((p) => ({ x: cx + (p.x - cx) * scale + dx, y: cy + (p.y - cy) * scale + dy })) as Quad;
}

/* ------------------------------------------------------------------ templates */

interface PreparedBank {
  size: number;
  length: number;
  itemSize: number;
  itemLength: number;
  champions: Array<{ id: number; name: string; vec: Float32Array }>;
  items: Array<{ id: number; name: string; vec: Float32Array }>;
}

const prepared = new WeakMap<TemplateBank, PreparedBank>();

/** Zero-mean, unit-length copy, so a dot product is the cosine regardless of the bank's scale. */
function normalise(values: ArrayLike<number>): Float32Array {
  const out = new Float32Array(values.length);
  let mean = 0;
  for (let i = 0; i < values.length; i++) mean += values[i];
  mean /= values.length || 1;
  let norm = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] - mean;
    out[i] = v;
    norm += v * v;
  }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

function prepare(bank: TemplateBank): PreparedBank {
  const cached = prepared.get(bank);
  if (cached) return cached;
  const size = bank.size || 16;
  const length = size * size * 3;
  const itemSize = bank.itemSize || size;
  const itemLength = itemSize * itemSize * 3;
  const pick = <T extends { id: number; name: string; vec: number[] }>(entries: T[] | undefined, expected: number) =>
    (entries ?? []).filter((e) => Array.isArray(e.vec) && e.vec.length === expected).map((e) => ({ id: e.id, name: e.name, vec: normalise(e.vec) }));
  const result = { size, length, itemSize, itemLength, champions: pick(bank.champions, length), items: pick(bank.items, itemLength) };
  prepared.set(bank, result);
  return result;
}

/* ------------------------------------------------------------------ sampling */

export interface Frame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

const MAX_FRAME_WIDTH = 1600;

export function frameFromSource(source: CanvasImageSource, sourceWidth: number, sourceHeight: number): Frame {
  const scale = Math.min(1, MAX_FRAME_WIDTH / sourceWidth);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("This browser would not give the detector a 2D canvas");
  ctx.drawImage(source, 0, 0, width, height);
  return { data: ctx.getImageData(0, 0, width, height).data, width, height };
}

/** Area-sample a square patch (centre and side in pixels) into a `size x size` RGB vector. */
function samplePatch(frame: Frame, cx: number, cy: number, side: number, size: number, out: Float32Array): void {
  const { data, width, height } = frame;
  const cell = side / size;
  const taps = cell > 2 ? 2 : 1;
  let o = 0;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let ty = 0; ty < taps; ty++) {
        for (let tx = 0; tx < taps; tx++) {
          const x = Math.max(0, Math.min(width - 1, Math.round(cx - side / 2 + (i + (tx + 0.5) / taps) * cell)));
          const y = Math.max(0, Math.min(height - 1, Math.round(cy - side / 2 + (j + (ty + 0.5) / taps) * cell)));
          const p = (y * width + x) * 4;
          r += data[p];
          g += data[p + 1];
          b += data[p + 2];
        }
      }
      const n = taps * taps * 255;
      out[o++] = r / n;
      out[o++] = g / n;
      out[o++] = b / n;
    }
  }
}

function topMatches(patch: Float32Array, templates: PreparedBank["champions"], keep: number): Candidate[] {
  const unit = normalise(patch);
  const best: Candidate[] = [];
  for (const template of templates) {
    let dot = 0;
    const vec = template.vec;
    for (let i = 0; i < vec.length; i++) dot += unit[i] * vec[i];
    if (best.length < keep || dot > best[best.length - 1].score) {
      best.push({ championId: template.id, name: template.name, score: dot });
      best.sort((a, b) => b.score - a.score);
      if (best.length > keep) best.pop();
    }
  }
  return best;
}

/* ------------------------------------------------------------------ stars */

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let hue = 0;
  if (delta > 0) {
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return [hue, max === 0 ? 0 : delta / max, max / 255];
}

/** Vote on the star badge colour in a band above the portrait: bronze 1, silver 2, gold 3. */
function readStar(frame: Frame, cx: number, top: number, bandWidth: number, bandHeight: number): { star: Star; known: boolean } {
  const { data, width, height } = frame;
  let bronze = 0;
  let silver = 0;
  let gold = 0;
  let total = 0;
  const x0 = Math.max(0, Math.round(cx - bandWidth / 2));
  const x1 = Math.min(width - 1, Math.round(cx + bandWidth / 2));
  const y0 = Math.max(0, Math.round(top));
  const y1 = Math.min(height - 1, Math.round(top + bandHeight));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = (y * width + x) * 4;
      const [h, s, v] = rgbToHsv(data[p], data[p + 1], data[p + 2]);
      total++;
      if (h >= 36 && h <= 58 && s > 0.55 && v > 0.78) gold++;
      else if (h >= 14 && h <= 34 && s > 0.4 && s < 0.8 && v > 0.42 && v < 0.82) bronze++;
      else if (s < 0.16 && v > 0.8) silver++;
    }
  }
  const floor = Math.max(4, total * 0.035);
  const top3 = Math.max(gold, silver, bronze);
  if (top3 < floor) return { star: 2, known: false };
  if (gold === top3) return { star: 3, known: true };
  if (silver === top3) return { star: 2, known: true };
  return { star: 1, known: true };
}

/* ------------------------------------------------------------------ detect */

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Read every hex under the quad. Thresholding into units happens in `pickDetections`. */
export function readBoard(frame: Frame, quad: Quad, bank: TemplateBank, quick = false): DetectionResult {
  const templates = prepare(bank);
  const patch = new Float32Array(templates.length);
  const itemPatch = new Float32Array(templates.itemLength);
  const footprints = hexFootprints(quad);
  const readings: HexReading[] = [];
  // The portrait may fill the hex (planner art), sit inside it, or stand above it (a 3D model
  // on a tilted arena), so each hex is read at a few sizes and lifts and the best one kept.
  const variants: Array<{ lift: number; size: number }> = quick
    ? [
        { lift: 0, size: 0.8 },
        { lift: 0, size: 0.6 },
      ]
    : [
        { lift: 0, size: 0.56 },
        { lift: 0, size: 0.68 },
        { lift: 0, size: 0.82 },
        { lift: 0, size: 1 },
        { lift: 0.4, size: 0.9 },
        { lift: 0.8, size: 0.9 },
      ];

  ARENA_HEXES.forEach((hex, index) => {
    const foot = footprints[index];
    const cx = foot.centre.x * frame.width;
    const cy = foot.centre.y * frame.height;
    const h = foot.height * frame.height;
    // A regular hex is sqrt(3)/2 as wide as it is tall; on a stretched grid trust the tighter axis.
    const w = Math.min(foot.width * frame.width, h * (SQ3 / 2) * 1.25);
    let best: Candidate[] = [];
    let lift = 0;
    let side = w * 0.86;
    for (const variant of variants) {
      const s = w * variant.size;
      samplePatch(frame, cx, cy - variant.lift * h * 0.5, s, templates.size, patch);
      const matches = topMatches(patch, templates.champions, 4);
      if (matches.length && (!best.length || matches[0].score > best[0].score)) {
        best = matches;
        lift = variant.lift;
        side = s;
      }
    }
    const portraitY = cy - lift * h * 0.5;
    const star = quick ? { star: 2 as Star, known: false } : readStar(frame, cx, portraitY - side * 0.78, side * 0.9, side * 0.3);

    const items: number[] = [];
    if (!quick && templates.items.length > 0) {
      const slotSide = side * 0.3;
      for (let k = 0; k < 3; k++) {
        samplePatch(frame, cx + (k - 1) * slotSide * 1.05, portraitY + side * 0.5 + slotSide * 0.2, slotSide, templates.itemSize, itemPatch);
        const matches = topMatches(itemPatch, templates.items, 2);
        if (matches.length && matches[0].score >= 0.62 && matches[0].score - (matches[1]?.score ?? 0) >= 0.04) items.push(matches[0].championId);
      }
    }

    readings.push({ team: hex.team, slot: hex.slot, row: hex.row, col: hex.col, centre: foot.centre, best, star: star.star, starKnown: star.known, items });
  });

  const scores = readings.map((r) => r.best[0]?.score ?? 0);
  const mid = median(scores);
  const spread = median(scores.map((s) => Math.abs(s - mid))) || 0.02;
  return { readings, median: mid, spread };
}

/**
 * Turn readings into units. `sensitivity` runs 0 (strict) to 1 (eager); the bar is the
 * frame's own background level plus a margin, never below an absolute floor.
 */
export function pickDetections(result: DetectionResult, sensitivity: number, scope: DetectScope): Detection[] {
  const strictness = 1 - Math.max(0, Math.min(1, sensitivity));
  const floor = 0.3 + strictness * 0.3;
  const bar = Math.max(floor, result.median + result.spread * (1.5 + strictness * 4));
  const out: Detection[] = [];
  for (const reading of result.readings) {
    if (scope === "mine" && reading.team !== 0) continue;
    if (scope === "theirs" && reading.team !== 1) continue;
    const top = reading.best[0];
    if (!top || top.score < bar) continue;
    const margin = top.score - (reading.best[1]?.score ?? 0);
    const lift = (top.score - bar) / Math.max(0.05, 1 - bar);
    const confidence = Math.max(0.05, Math.min(0.99, 0.35 + lift * 0.9 + Math.min(0.2, margin * 1.6)));
    out.push({
      team: reading.team,
      slot: reading.slot,
      row: reading.row,
      col: reading.col,
      championId: top.championId,
      name: top.name,
      confidence,
      score: top.score,
      star: reading.star,
      starKnown: reading.starKnown,
      items: reading.items,
      alternatives: reading.best.slice(1),
    });
  }
  return out;
}

/** How well a quad sits on the frame: the mean of its dozen strongest hex matches. */
function fitScore(frame: Frame, quad: Quad, bank: TemplateBank): number {
  const scores = readBoard(frame, quad, bank, true)
    .readings.map((r) => r.best[0]?.score ?? 0)
    .sort((a, b) => b - a)
    .slice(0, 12);
  return scores.reduce((sum, s) => sum + s, 0) / Math.max(1, scores.length);
}

/**
 * Auto-fit: nudge and scale the current quad to where portrait matches are strongest.
 * A coarse 5x5x3 search followed by a finer pass around the winner, yielding between
 * evaluations so the page keeps painting.
 */
export async function autoFitQuad(frame: Frame, start: Quad, bank: TemplateBank, onProgress?: (fraction: number) => void): Promise<{ quad: Quad; score: number; improved: boolean }> {
  const baseline = fitScore(frame, start, bank);
  let best = { quad: start, score: baseline };
  const passes = [
    { step: 0.02, scales: [0.94, 1, 1.06], reach: 2 },
    { step: 0.007, scales: [0.98, 1, 1.02], reach: 1 },
  ];
  const totalEvals = passes.reduce((sum, p) => sum + (p.reach * 2 + 1) ** 2 * p.scales.length, 0);
  let done = 0;
  for (const pass of passes) {
    const origin = best.quad;
    for (const scale of pass.scales) {
      for (let iy = -pass.reach; iy <= pass.reach; iy++) {
        for (let ix = -pass.reach; ix <= pass.reach; ix++) {
          const quad = shiftQuad(origin, ix * pass.step, iy * pass.step, scale);
          const score = fitScore(frame, quad, bank);
          if (score > best.score) best = { quad, score };
          done++;
        }
        onProgress?.(done / totalEvals);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
  }
  return { ...best, improved: best.score > baseline + 0.005 };
}
