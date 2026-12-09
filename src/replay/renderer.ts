import { NASHMAX } from "../brand";
import { monogram } from "../data/schema";
import { ARENA_HEXES, TEAM_ROWS, boardXY, traceHex } from "../lib/hex";
import { INK, TEAM_INK, costInk, type PlateLayout } from "../lib/plate";
import type { IconCache } from "./iconCache";
import { eventRange, lastPosition, posesAt, type Pose, type TraceModel } from "./traceModel";

export interface RenderOptions {
  /** Paint the ground and hex grid too (GIF export); the live player keeps the SVG grid. */
  grid: boolean;
  icons: IconCache;
  champIcon: (id: number) => string | null;
  /** Unit to emphasise (hovered in the damage meter). */
  focus?: number | null;
}

const TOKEN = 0.6;
const SANS = '"Geist Variable", system-ui, sans-serif';
const MONO = NASHMAX ? '"Geist Mono", ui-monospace, monospace' : '"JetBrains Mono Variable", ui-monospace, monospace';

const easeOut = (p: number) => 1 - (1 - p) ** 3;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/*
 * NashMax tokens are lit dot clusters (no game art): a disc of cost-coloured LED dots, the
 * same pitch as the SVG board's (5 plate units for a 30-unit token). Sprites are cached by
 * colour and pixel radius.
 */
const ledSprites = new Map<string, HTMLCanvasElement>();
function ledSprite(color: string, radius: number): HTMLCanvasElement {
  const r = Math.max(4, Math.round(radius));
  const key = `${color}:${r}`;
  const cached = ledSprites.get(key);
  if (cached) return cached;
  if (ledSprites.size > 96) ledSprites.clear();
  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = r * 2;
  const g = sprite.getContext("2d")!;
  const pitch = r / 6;
  const dot = pitch * 0.3;
  g.fillStyle = color;
  for (let y = r - pitch * Math.floor(r / pitch); y < r * 2; y += pitch) {
    for (let x = r - pitch * Math.floor(r / pitch); x < r * 2; x += pitch) {
      if (Math.hypot(x - r, y - r) > r - dot * 1.4) continue;
      g.beginPath();
      g.arc(x, y, dot, 0, Math.PI * 2);
      g.fill();
    }
  }
  ledSprites.set(key, sprite);
  return sprite;
}

export function drawArena(ctx: CanvasRenderingContext2D, layout: PlateLayout): void {
  const { R, ox, oy } = layout;
  for (const hex of ARENA_HEXES) {
    traceHex(ctx, ox + hex.x * R, oy + hex.y * R, R * 0.93);
    ctx.fillStyle = hex.row < TEAM_ROWS ? INK.hexA : INK.hexB;
    ctx.fill();
    ctx.lineWidth = Math.max(1, R * 0.02);
    ctx.strokeStyle = INK.hexLine;
    ctx.stroke();
  }
}

function drawToken(ctx: CanvasRenderingContext2D, pose: Pose, cx: number, cy: number, R: number, opts: RenderOptions, dim: number): void {
  const { unit, frame } = pose;
  const team = unit.team === 1 ? 1 : 0;
  const ink = TEAM_INK[team];
  const radius = R * TOKEN * (unit.is_summon ? 0.82 : 1);

  ctx.save();
  ctx.globalAlpha = dim;

  // Grounding shadow.
  ctx.beginPath();
  ctx.ellipse(cx, cy + radius * 0.92, radius * 0.9, radius * 0.3, 0, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0,0,0,0.38)";
  ctx.fill();

  // Portrait disc.
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = INK.slate;
  ctx.fill();
  ctx.clip();
  const image = opts.icons.get(opts.champIcon(unit.champion_id));
  if (image && !unit.is_summon) {
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, cx - radius, cy - radius, radius * 2, radius * 2);
  } else {
    const label = monogram(unit.summon_name || unit.name);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (NASHMAX) {
      ctx.drawImage(ledSprite(costInk(unit.cost), radius), cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.font = `700 ${Math.round(radius * 0.74)}px ${SANS}`;
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(2, radius * 0.2);
      ctx.strokeStyle = INK.slate;
      ctx.strokeText(label, cx, cy + radius * 0.04);
    } else {
      ctx.fillStyle = alpha(costInk(unit.cost), 0.3);
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.font = `600 ${Math.round(radius * 0.78)}px ${SANS}`;
    }
    ctx.fillStyle = INK.ink;
    ctx.fillText(label, cx, cy + radius * 0.04);
  }
  ctx.restore();

  // Team ring; a 3-star earns a brass keyline outside it.
  ctx.lineWidth = Math.max(1.5, R * 0.055);
  ctx.strokeStyle = ink;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  if (unit.star >= 3) {
    ctx.lineWidth = Math.max(1, R * 0.03);
    ctx.strokeStyle = INK.brass;
    ctx.beginPath();
    ctx.arc(cx, cy, radius + R * 0.07, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (opts.focus === unit.uid) {
    ctx.lineWidth = Math.max(1, R * 0.03);
    ctx.strokeStyle = INK.ink;
    ctx.setLineDash([R * 0.12, R * 0.1]);
    ctx.beginPath();
    ctx.arc(cx, cy, radius + R * 0.16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Star pips under the disc.
  const stars = Math.max(1, Math.min(3, unit.star));
  const pip = Math.max(1.6, R * 0.055);
  for (let i = 0; i < stars; i++) {
    ctx.beginPath();
    ctx.arc(cx + (i - (stars - 1) / 2) * pip * 3, cy + radius + pip * 2.2, pip, 0, Math.PI * 2);
    ctx.fillStyle = stars >= 3 ? INK.brass : INK.ink;
    ctx.fill();
  }

  // Health (with shield) and mana bars above.
  const barW = R * 1.26;
  const barH = Math.max(3, R * 0.11);
  const bx = cx - barW / 2;
  const by = cy - radius - barH * 2.4;
  const maxHp = Math.max(1, frame.mhp || unit.max_hp || 1);
  const span = Math.max(maxHp, pose.hp + pose.shield);
  ctx.fillStyle = INK.barTrack;
  ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2 + (frame.mmn > 0 ? barH * 0.6 + 1 : 0));
  ctx.fillStyle = ink;
  ctx.fillRect(bx, by, barW * clamp01(pose.hp / span), barH);
  if (pose.shield > 0) {
    ctx.fillStyle = INK.shield;
    ctx.fillRect(bx + barW * clamp01(pose.hp / span), by, barW * clamp01(pose.shield / span), barH);
  }
  if (frame.mmn > 0) {
    ctx.fillStyle = alpha(INK.mana, 0.85);
    ctx.fillRect(bx, by + barH + 1, barW * clamp01(pose.mana / frame.mmn), barH * 0.6);
  }
  ctx.restore();
}

function drawBadge(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, R: number, color: string): void {
  const size = Math.max(8, Math.round(R * 0.21));
  ctx.font = `600 ${size}px ${SANS}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const width = ctx.measureText(text).width + size * 0.9;
  const height = size * 1.5;
  ctx.fillStyle = INK.badge;
  ctx.beginPath();
  ctx.roundRect(cx - width / 2, cy - height / 2, width, height, height / 2);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fillText(text, cx, cy + size * 0.06);
}

export function drawReplay(ctx: CanvasRenderingContext2D, layout: PlateLayout, model: TraceModel, tick: number, opts: RenderOptions): void {
  const { R, ox, oy } = layout;
  const px = (x: number, y: number): [number, number] => [ox + x * R, oy + y * R];
  if (opts.grid) drawArena(ctx, layout);

  const poses = posesAt(model, tick);
  const where = (uid: number): [number, number] | null => {
    const pose = poses.get(uid);
    if (pose) return px(pose.x, pose.y);
    const last = lastPosition(model, uid, tick);
    return last ? px(last[0], last[1]) : null;
  };
  const teamOf = (uid: number) => (model.units.get(uid)?.team === 1 ? 1 : 0);

  // Spell footprints.
  const [c0, c1] = eventRange(model, tick - 14, tick);
  for (let i = c0; i < c1; i++) {
    const e = model.events[i];
    if (e.kind !== "cast" || !e.aoe?.length) continue;
    const fade = 1 - clamp01((tick - e.t) / 14);
    for (const [r, c] of e.aoe) {
      const [bx, by] = boardXY(r, c);
      const [x, y] = px(bx, by);
      traceHex(ctx, x, y, R * 0.93);
      ctx.fillStyle = alpha(TEAM_INK[teamOf(e.u)], 0.26 * fade);
      ctx.fill();
    }
  }

  // Targeting lines.
  ctx.lineWidth = Math.max(1, R * 0.022);
  for (const pose of poses.values()) {
    const target = pose.frame.tgt >= 0 ? poses.get(pose.frame.tgt) : undefined;
    if (!target) continue;
    const [x0, y0] = px(pose.x, pose.y);
    const [x1, y1] = px(target.x, target.y);
    const emphasised = opts.focus === pose.unit.uid;
    ctx.strokeStyle = alpha(TEAM_INK[pose.unit.team === 1 ? 1 : 0], emphasised ? 0.75 : 0.2);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }

  // Melee lunges and projectiles in flight are read from the attack events around `tick`.
  const lunge = new Map<number, [number, number]>();
  const [a0, a1] = eventRange(model, tick - 3, tick + 6);
  for (let i = a0; i < a1; i++) {
    const e = model.events[i];
    if (e.kind !== "attack") continue;
    const from = where(e.u);
    const to = where(e.tgt);
    if (!from || !to) continue;
    if (e.ranged) {
      const p = 1 - (e.t - tick) / 6;
      if (p < 0 || p > 1) continue;
      const x = from[0] + (to[0] - from[0]) * p;
      const y = from[1] + (to[1] - from[1]) * p;
      const tail = 0.12;
      ctx.strokeStyle = alpha(TEAM_INK[teamOf(e.u)], 0.9);
      ctx.lineWidth = Math.max(1.5, R * (e.crit ? 0.075 : 0.05));
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x - (to[0] - from[0]) * tail * p, y - (to[1] - from[1]) * tail * p);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.lineCap = "butt";
    } else {
      const p = (tick - (e.t - 3)) / 6;
      if (p < 0 || p > 1) continue;
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      const reach = Math.sin(Math.PI * p) * R * 0.24;
      lunge.set(e.u, [((to[0] - from[0]) / length) * reach, ((to[1] - from[1]) / length) * reach]);
    }
  }

  // Death ghosts.
  const [d0, d1] = eventRange(model, tick - 16, tick);
  for (let i = d0; i < d1; i++) {
    const e = model.events[i];
    if (e.kind !== "death") continue;
    const p = clamp01((tick - e.t) / 16);
    const [bx, by] = boardXY(e.r, e.c);
    const last = lastPosition(model, e.u, e.t);
    const [x, y] = last ? px(last[0], last[1]) : px(bx, by);
    const radius = R * TOKEN * (1 - 0.25 * easeOut(p));
    ctx.strokeStyle = alpha(TEAM_INK[teamOf(e.u)], 0.7 * (1 - p));
    ctx.lineWidth = Math.max(1.5, R * 0.05);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
    const arm = radius * 0.42;
    ctx.beginPath();
    ctx.moveTo(x - arm, y - arm);
    ctx.lineTo(x + arm, y + arm);
    ctx.moveTo(x + arm, y - arm);
    ctx.lineTo(x - arm, y + arm);
    ctx.stroke();
  }

  // Units, back rows first so nearer tokens overlap farther ones.
  const ordered = [...poses.values()].sort((a, b) => a.y - b.y || a.unit.uid - b.unit.uid);
  for (const pose of ordered) {
    const [x, y] = px(pose.x, pose.y);
    const offset = lunge.get(pose.unit.uid);
    const dim = opts.focus != null && opts.focus !== pose.unit.uid ? 0.55 : 1;
    drawToken(ctx, pose, x + (offset?.[0] ?? 0), y + (offset?.[1] ?? 0), R, opts, dim);
  }

  // Status: crowd control, casting.
  const [s0, s1] = eventRange(model, tick - 120, tick);
  const control = new Map<number, string>();
  for (let i = s0; i < s1; i++) {
    const e = model.events[i];
    if (e.kind === "cc" && e.t + e.dur > tick) control.set(e.tgt, e.cc);
  }
  for (const pose of ordered) {
    const [x, y] = px(pose.x, pose.y);
    const state = pose.frame.st;
    const label = control.get(pose.unit.uid) ?? (state === "stunned" ? "stun" : null);
    if (label) {
      ctx.setLineDash([R * 0.1, R * 0.09]);
      ctx.strokeStyle = INK.shield;
      ctx.lineWidth = Math.max(1, R * 0.035);
      ctx.beginPath();
      ctx.arc(x, y, R * (TOKEN + 0.13), tick * 0.12, tick * 0.12 + Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      drawBadge(ctx, label.replace(/_/g, " ").toUpperCase(), x, y + R * 0.02, R, INK.shield);
    } else if (state === "untargetable") {
      drawBadge(ctx, "UNTARGETABLE", x, y, R, INK.ink2);
    }
  }

  // Hits, casts and their numbers.
  const [h0, h1] = eventRange(model, tick - 26, tick);
  for (let i = h0; i < h1; i++) {
    const e = model.events[i];
    const age = tick - e.t;
    if (e.kind === "attack") {
      const at = where(e.tgt);
      if (!at) continue;
      if (age <= 4) {
        const p = age / 4;
        ctx.strokeStyle = alpha(INK.ink, (e.crit ? 0.95 : 0.6) * (1 - p));
        ctx.lineWidth = Math.max(1, R * 0.04);
        ctx.beginPath();
        ctx.arc(at[0], at[1], R * (0.2 + 0.36 * easeOut(p)), 0, Math.PI * 2);
        ctx.stroke();
      }
      const victim = model.units.get(e.tgt);
      const heavy = victim ? e.dmg >= victim.max_hp * (e.crit ? 0.07 : 0.12) : e.crit;
      if (heavy && age <= 16 && e.dmg > 0) {
        const p = age / 16;
        const jitter = (((i * 37) % 7) - 3) * R * 0.09;
        ctx.font = `${e.crit ? 700 : 500} ${Math.round(R * (e.crit ? 0.33 : 0.26))}px ${MONO}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = Math.max(2, R * 0.07);
        ctx.strokeStyle = alpha(INK.ground, 0.85 * (1 - p * p));
        ctx.fillStyle = alpha(e.crit ? INK.ink : TEAM_INK[teamOf(e.u)], 1 - p * p);
        const text = String(Math.round(e.dmg));
        const y = Math.max(R * 0.3, at[1] - R * (0.95 + ((i * 53) % 3) * 0.22 + 0.6 * easeOut(p)));
        ctx.strokeText(text, at[0] + jitter, y);
        ctx.fillText(text, at[0] + jitter, y);
      }
    } else if (e.kind === "cast") {
      const at = where(e.u);
      if (!at) continue;
      const ink = TEAM_INK[teamOf(e.u)];
      if (age <= 12) {
        const p = age / 12;
        ctx.strokeStyle = alpha(ink, 0.9 * (1 - p));
        ctx.lineWidth = Math.max(1.5, R * 0.06 * (1 - p * 0.6));
        ctx.beginPath();
        ctx.arc(at[0], at[1], R * (TOKEN + 0.1 + 0.75 * easeOut(p)), 0, Math.PI * 2);
        ctx.stroke();
      }
      const p = age / 26;
      const fade = 1 - p * p;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `600 ${Math.max(9, Math.round(R * 0.23))}px ${SANS}`;
      ctx.lineWidth = Math.max(2, R * 0.08);
      ctx.strokeStyle = alpha(INK.ground, 0.9 * fade);
      ctx.fillStyle = alpha(INK.ink, fade);
      const labelY = Math.max(R * 0.28, at[1] - R * (1.22 + 0.25 * easeOut(p)));
      const spell = e.spell.length > 22 ? `${e.spell.slice(0, 21).trimEnd()}…` : e.spell;
      if (age <= 20) {
        ctx.strokeText(spell, at[0], labelY);
        ctx.fillText(spell, at[0], labelY);
      }
      if (e.dmg > 0) {
        const first = e.targets.length ? where(e.targets[0]) : null;
        const anchor = first ?? at;
        ctx.font = `700 ${Math.round(R * 0.36)}px ${MONO}`;
        ctx.strokeStyle = alpha(INK.ground, 0.9 * fade);
        ctx.fillStyle = alpha(ink, fade);
        const text = String(Math.round(e.dmg));
        const y = Math.max(R * 0.3, anchor[1] - R * (0.6 + 0.7 * easeOut(p)));
        ctx.strokeText(text, anchor[0], y);
        ctx.fillText(text, anchor[0], y);
      }
    }
  }
}
