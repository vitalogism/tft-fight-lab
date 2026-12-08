import { BOARD_H, BOARD_W, boardXY, slotToArena, type Team } from "./hex";

/**
 * The plate: one drawing of the arena shared by the SVG editor, the canvas replay and the
 * GIF export. Everything is expressed in viewBox units (50 units per hex radius) with a
 * margin for the row letters, column numbers and registration marks.
 */
export const HEX_R = 50;
export const PLATE_PAD = { top: 26, right: 26, bottom: 26, left: 40 };
export const PLATE_W = BOARD_W * HEX_R + PLATE_PAD.left + PLATE_PAD.right;
export const PLATE_H = BOARD_H * HEX_R + PLATE_PAD.top + PLATE_PAD.bottom;

export function plateXY(row: number, col: number): [number, number] {
  const [x, y] = boardXY(row, col);
  return [PLATE_PAD.left + x * HEX_R, PLATE_PAD.top + y * HEX_R];
}

export function plateSlotXY(team: Team, slot: number): [number, number] {
  const [r, c] = slotToArena(team, slot);
  return plateXY(r, c);
}

/** Convert a point in hex radii to plate units. */
export function radiiToPlate(x: number, y: number): [number, number] {
  return [PLATE_PAD.left + x * HEX_R, PLATE_PAD.top + y * HEX_R];
}

export interface PlateLayout {
  /** Pixels per plate unit. */
  scale: number;
  /** Hex radius in pixels. */
  R: number;
  /** Pixel offset of the board origin. */
  ox: number;
  oy: number;
}

export function plateLayout(pixelWidth: number, offsetX = 0, offsetY = 0): PlateLayout {
  const scale = pixelWidth / PLATE_W;
  return { scale, R: HEX_R * scale, ox: offsetX + PLATE_PAD.left * scale, oy: offsetY + PLATE_PAD.top * scale };
}

/** Colours the canvas shares with the stylesheet tokens. */
export const INK = {
  ground: "#090c12",
  plate: "#0c1018",
  hexA: "#0f1722",
  hexB: "#17131a",
  hexLine: "rgba(255,255,255,0.09)",
  ink: "#e8ecf3",
  ink2: "#aab3c2",
  ink3: "#7d8798",
  teamA: "#38bdf8",
  teamB: "#fb7185",
  brass: "#f5b942",
  gain: "#34d399",
  slate: "#151c29",
  barTrack: "#05070b",
  mana: "#c9d4ea",
  shield: "#f4f6fa",
} as const;

export const TEAM_INK = [INK.teamA, INK.teamB] as const;

export const COST_INK: Record<number, string> = {
  1: "#8792a4",
  2: "#4fae7b",
  3: "#4f8fe0",
  4: "#b06acb",
  5: "#e0a53a",
  7: "#f0d9e6",
};

export function costInk(cost: number): string {
  return COST_INK[cost >= 7 ? 7 : Math.max(1, Math.min(5, cost))];
}
