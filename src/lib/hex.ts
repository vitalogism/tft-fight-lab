/**
 * Set 19 arena geometry (pointy-top hexes, `even_r` stagger: even arena rows sit half a
 * hex to the right). Mirrors `src/combat_eng.rs`:
 *   - a team's board slot is `row * 7 + col`, row 0 = frontline;
 *   - Team A occupies arena rows 0..3 (row 3 is its frontline), drawn at the bottom;
 *   - Team B is the same layout rotated 180°, on arena rows 4..7.
 */

export const ROWS = 8;
export const COLS = 7;
export const TEAM_ROWS = 4;
export const TEAM_SLOTS = TEAM_ROWS * COLS;
export const SQ3 = Math.sqrt(3);

/** Board extent in hex radii. */
export const BOARD_W = 7.5 * SQ3;
export const BOARD_H = (ROWS - 1) * 1.5 + 2;

export type Team = 0 | 1;

export function rowShifted(row: number): boolean {
  return (Math.round(row) & 1) === 0;
}

/** Hex centre in hex radii; x right, y down, Team A at the bottom. */
export function boardXY(row: number, col: number): [number, number] {
  const x = (col + (rowShifted(row) ? 0.5 : 0)) * SQ3 + SQ3 / 2;
  const y = (ROWS - 1 - row) * 1.5 + 1;
  return [x, y];
}

export function slotToArena(team: Team, slot: number): [number, number] {
  const row = Math.floor(slot / COLS);
  const col = slot % COLS;
  const arenaRow = TEAM_ROWS - 1 - row;
  return team === 0 ? [arenaRow, col] : [ROWS - 1 - arenaRow, COLS - 1 - col];
}

export function arenaToSlot(arenaRow: number, arenaCol: number): { team: Team; slot: number } {
  if (arenaRow < TEAM_ROWS) return { team: 0, slot: (TEAM_ROWS - 1 - arenaRow) * COLS + arenaCol };
  const localRow = ROWS - 1 - arenaRow;
  return { team: 1, slot: (TEAM_ROWS - 1 - localRow) * COLS + (COLS - 1 - arenaCol) };
}

export function slotXY(team: Team, slot: number): [number, number] {
  const [r, c] = slotToArena(team, slot);
  return boardXY(r, c);
}

/** Plate coordinate of a team slot: row letter A (front) to D (back), column 1..7. */
export function slotLabel(slot: number): string {
  return "ABCD"[Math.floor(slot / COLS)] + String((slot % COLS) + 1);
}

export function mirrorSlot(slot: number): number {
  return Math.floor(slot / COLS) * COLS + (COLS - 1 - (slot % COLS));
}

export function axial(row: number, col: number): [number, number] {
  return [col - ((row + (row & 1)) >> 1), row];
}

export function hexDist(r1: number, c1: number, r2: number, c2: number): number {
  const [q1, a1] = axial(r1, c1);
  const [q2, a2] = axial(r2, c2);
  const dq = q1 - q2;
  const dr = a1 - a2;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}

export function slotDist(a: number, b: number): number {
  const [r1, c1] = slotToArena(0, a);
  const [r2, c2] = slotToArena(0, b);
  return hexDist(r1, c1, r2, c2);
}

const SHIFTED_DELTAS: Array<[number, number]> = [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]];
const PLAIN_DELTAS: Array<[number, number]> = [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]];

export function neighbors(row: number, col: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [dr, dc] of rowShifted(row) ? SHIFTED_DELTAS : PLAIN_DELTAS) {
    const r = row + dr;
    const c = col + dc;
    if (r >= 0 && r < ROWS && c >= 0 && c < COLS) out.push([r, c]);
  }
  return out;
}

/** SVG `points` for a pointy-top hex of circumradius `radius`. */
export function hexPoints(cx: number, cy: number, radius: number): string {
  let out = "";
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 90);
    out += `${(cx + radius * Math.cos(a)).toFixed(2)},${(cy + radius * Math.sin(a)).toFixed(2)} `;
  }
  return out.trimEnd();
}

export function traceHex(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 90);
    const x = cx + radius * Math.cos(a);
    const y = cy + radius * Math.sin(a);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export interface ArenaHex {
  row: number;
  col: number;
  team: Team;
  slot: number;
  x: number;
  y: number;
}

export const ARENA_HEXES: ArenaHex[] = (() => {
  const out: ArenaHex[] = [];
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const [x, y] = boardXY(row, col);
      out.push({ row, col, ...arenaToSlot(row, col), x, y });
    }
  }
  return out;
})();

/** Nearest arena hex to a point given in hex radii, or null when outside the board. */
export function nearestHex(x: number, y: number, maxDist = 1.05): ArenaHex | null {
  let best: ArenaHex | null = null;
  let bestD = maxDist * maxDist;
  for (const hex of ARENA_HEXES) {
    const d = (hex.x - x) ** 2 + (hex.y - y) ** 2;
    if (d <= bestD) {
      bestD = d;
      best = hex;
    }
  }
  return best;
}
