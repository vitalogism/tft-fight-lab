import { NASHMAX } from "../brand";
import { GifWriter, PaletteBuilder } from "../lib/gif";
import { INK, PLATE_H, PLATE_W, TEAM_INK, plateLayout } from "../lib/plate";
import type { IconCache } from "./iconCache";
import { drawReplay } from "./renderer";
import { aliveCounts, type TraceModel } from "./traceModel";

export interface GifPanel {
  model: TraceModel;
  /** Caption under the plate, e.g. "Before" / "After"; empty for a single replay. */
  label: string;
  /** Team A win rate over the trial set, 0..1. */
  winRate: number;
}

export interface GifRequest {
  panels: GifPanel[];
  title: string;
  names: [string, string];
  engineLabel: string;
  icons: IconCache;
  champIcon: (id: number) => string | null;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

const SERIF = NASHMAX ? '"Geist Variable", system-ui, sans-serif' : '"Newsreader Variable", Georgia, serif';
const SANS = '"Geist Variable", system-ui, sans-serif';
const MONO = NASHMAX ? '"Geist Mono", ui-monospace, monospace' : '"JetBrains Mono Variable", ui-monospace, monospace';

const HEADER = 58;
const CAPTION = 34;
const FOOTER = 22;
const GUTTER = 14;
const MAX_FRAMES = 200;
const PLAYBACK_RATE = 1.6;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function clock(seconds: number): string {
  return `${seconds.toFixed(1).padStart(4, "0")}s`;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 4 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Render the replay (or a before / after pair) to an animated GIF, entirely in the page. */
export async function exportReplayGif(request: GifRequest): Promise<Blob> {
  const { panels } = request;
  const split = panels.length > 1;
  const panelWidth = split ? 400 : 520;
  const plateHeight = Math.round((panelWidth * PLATE_H) / PLATE_W);
  const width = panelWidth * panels.length + GUTTER * (panels.length + 1);
  const height = HEADER + plateHeight + CAPTION + FOOTER;

  await Promise.all([
    request.icons.preload(panels.flatMap((p) => [...p.model.units.values()].map((u) => request.champIcon(u.champion_id)))),
    document.fonts?.load(`600 14px ${SANS}`),
    document.fonts?.load(`500 14px ${MONO}`),
    document.fonts?.load(`500 20px ${SERIF}`),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("This browser would not give the exporter a 2D canvas");

  const longest = Math.max(...panels.map((p) => p.model.total));
  const dt = panels[0].model.dt;
  const step = Math.max(3, Math.ceil(longest / MAX_FRAMES));
  const delayCs = Math.max(4, Math.round((step * dt * 100) / PLAYBACK_RATE));
  const ticks: number[] = [];
  for (let t = 0; t < longest; t += step) ticks.push(t);
  ticks.push(longest);

  const draw = (tick: number) => {
    ctx.fillStyle = INK.ground;
    ctx.fillRect(0, 0, width, height);

    // Masthead: title, then one win-probability rule per panel.
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.fillStyle = INK.ink;
    ctx.font = `500 19px ${SERIF}`;
    ctx.fillText(fitText(ctx, request.title, width - GUTTER * 2 - 70), GUTTER, 26);
    ctx.textAlign = "right";
    ctx.fillStyle = INK.ink3;
    ctx.font = `500 12px ${MONO}`;
    ctx.fillText(clock(Math.min(tick, longest) * dt), width - GUTTER, 25);

    panels.forEach((panel, index) => {
      const x = GUTTER + index * (panelWidth + GUTTER);
      const barY = 38;
      const share = Math.max(0, Math.min(1, panel.winRate));
      ctx.fillStyle = TEAM_INK[1];
      ctx.fillRect(x, barY, panelWidth, 5);
      ctx.fillStyle = TEAM_INK[0];
      ctx.fillRect(x, barY, panelWidth * share, 5);
      ctx.fillStyle = INK.ground;
      ctx.fillRect(x + panelWidth * share - 1, barY - 1, 2, 7);

      ctx.fillStyle = INK.plate;
      ctx.fillRect(x, HEADER - 6, panelWidth, plateHeight + 6);
      const layout = plateLayout(panelWidth, x, HEADER - 3);
      const at = Math.min(tick, panel.model.total);
      drawReplay(ctx, layout, panel.model, at, { grid: true, icons: request.icons, champIcon: request.champIcon });

      const captionY = HEADER + plateHeight + 21;
      ctx.textBaseline = "alphabetic";
      ctx.textAlign = "left";
      ctx.font = `600 12px ${SANS}`;
      ctx.fillStyle = TEAM_INK[0];
      const left = `${fitText(ctx, request.names[0], panelWidth * 0.3)} ${Math.round(share * 100)}%`;
      ctx.fillText(left, x, captionY);
      ctx.textAlign = "right";
      ctx.fillStyle = TEAM_INK[1];
      ctx.fillText(`${Math.round((1 - share) * 100)}% ${fitText(ctx, request.names[1], panelWidth * 0.3)}`, x + panelWidth, captionY);

      ctx.textAlign = "center";
      const ended = at >= panel.model.total;
      const [aliveA, aliveB] = aliveCounts(panel.model, at);
      if (ended) {
        const winner = panel.model.trace.winner_team;
        ctx.font = `500 15px ${SERIF}`;
        ctx.fillStyle = winner === 0 ? TEAM_INK[0] : winner === 1 ? TEAM_INK[1] : INK.ink2;
        const verdict = winner === 0 ? `${request.names[0]} wins` : winner === 1 ? `${request.names[1]} wins` : "Draw";
        ctx.fillText(panel.label ? `${panel.label}: ${verdict}` : verdict, x + panelWidth / 2, captionY);
      } else {
        ctx.font = `500 12px ${MONO}`;
        ctx.fillStyle = panel.label ? INK.brass : INK.ink2;
        ctx.fillText(panel.label ? `${panel.label} · ${aliveA} v ${aliveB}` : `${aliveA} v ${aliveB}`, x + panelWidth / 2, captionY);
      }
    });

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.font = `500 10px ${SANS}`;
    ctx.fillStyle = INK.ink3;
    ctx.fillText(request.engineLabel, GUTTER, height - 8);
    ctx.textAlign = "right";
    ctx.fillText(NASHMAX ? "NashMax · Positioning solver" : "TFT Fight Lab", width - GUTTER, height - 8);
  };

  // Pass 1: learn a palette from frames spread across the fight.
  const builder = new PaletteBuilder();
  const samples = Math.min(16, ticks.length);
  for (let i = 0; i < samples; i++) {
    if (request.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
    draw(ticks[Math.round((i * (ticks.length - 1)) / Math.max(1, samples - 1))]);
    builder.add(ctx.getImageData(0, 0, width, height).data, 3);
    request.onProgress?.((i / samples) * 0.12);
    if (i % 4 === 3) await pause();
  }
  const palette = builder.build(255);

  // Pass 2: encode.
  const writer = new GifWriter(width, height, palette);
  for (let i = 0; i < ticks.length; i++) {
    if (request.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
    draw(ticks[i]);
    const last = i === ticks.length - 1;
    writer.addFrame(ctx.getImageData(0, 0, width, height).data, last ? 220 : delayCs);
    request.onProgress?.(0.12 + ((i + 1) / ticks.length) * 0.88);
    if (i % 3 === 2) await pause();
  }
  return writer.finish();
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
