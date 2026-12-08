import type { CombatTrace, TraceEvent, TraceFrameUnit, TraceUnit } from "../engine/types";
import { boardXY } from "../lib/hex";

/** Indexed view over a trace v1 for random access by tick. */
export interface TraceModel {
  trace: CombatTrace;
  dt: number;
  total: number;
  units: Map<number, TraceUnit>;
  frameTicks: number[];
  frames: Array<Map<number, TraceFrameUnit>>;
  events: TraceEvent[];
  eventTicks: number[];
  deathTick: Map<number, number>;
  /** Per unit: [tick, damage, casts, kills] samples, ascending. */
  history: Map<number, Array<[number, number, number, number]>>;
}

export interface Pose {
  unit: TraceUnit;
  frame: TraceFrameUnit;
  /** Position in hex radii. */
  x: number;
  y: number;
  hp: number;
  shield: number;
  mana: number;
}

function lowerBound(values: number[], x: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBound(values: number[], x: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function buildTraceModel(trace: CombatTrace): TraceModel {
  const frames = [...(trace.frames ?? [])].sort((a, b) => a.t - b.t);
  const events = [...(trace.events ?? [])].sort((a, b) => a.t - b.t);
  const history = new Map<number, Array<[number, number, number, number]>>();
  for (const frame of frames) {
    for (const fu of frame.units ?? []) {
      let list = history.get(fu.u);
      if (!list) history.set(fu.u, (list = []));
      const last = list[list.length - 1];
      const dmg = Number(fu.dmg) || 0;
      if (!last || last[1] !== dmg || last[2] !== fu.casts || last[3] !== fu.kills) list.push([frame.t, dmg, fu.casts || 0, fu.kills || 0]);
    }
  }
  const deathTick = new Map<number, number>();
  for (const e of events) if (e.kind === "death" && !deathTick.has(e.u)) deathTick.set(e.u, e.t);
  const frameTicks = frames.map((f) => f.t);
  return {
    trace,
    dt: Number(trace.dt) || 0.05,
    total: Math.max(Number(trace.total_ticks) || 0, frameTicks.length ? frameTicks[frameTicks.length - 1] : 0, 1),
    units: new Map((trace.units ?? []).map((u) => [u.uid, u])),
    frameTicks,
    frames: frames.map((f) => new Map((f.units ?? []).map((fu) => [fu.u, fu]))),
    events,
    eventTicks: events.map((e) => e.t),
    deathTick,
    history,
  };
}

function framePos(fu: TraceFrameUnit): [number, number] {
  const a = boardXY(fu.r, fu.c);
  if (fu.mr != null && fu.mc != null && fu.mp != null) {
    const b = boardXY(fu.mr, fu.mc);
    const p = Math.max(0, Math.min(1, fu.mp));
    return [a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p];
  }
  return a;
}

export function frameIndex(model: TraceModel, tick: number): number {
  return Math.max(0, upperBound(model.frameTicks, tick) - 1);
}

/** Living units at a (fractional) tick, interpolated toward the next frame. */
export function posesAt(model: TraceModel, tick: number): Map<number, Pose> {
  const out = new Map<number, Pose>();
  if (model.frames.length === 0) return out;
  const k = frameIndex(model, tick);
  const current = model.frames[k];
  const next = k + 1 < model.frames.length ? model.frames[k + 1] : null;
  const span = next ? model.frameTicks[k + 1] - model.frameTicks[k] : 1;
  const alpha = next ? Math.max(0, Math.min(1, (tick - model.frameTicks[k]) / span)) : 0;
  for (const [uid, fu] of current) {
    const unit = model.units.get(uid);
    if (!unit || fu.st === "dead" || !(fu.hp > 0)) continue;
    let [x, y] = framePos(fu);
    let hp = fu.hp;
    let shield = fu.sh || 0;
    let mana = fu.mn || 0;
    const after = next?.get(uid);
    if (after) {
      const [x1, y1] = framePos(after);
      // Teleports (dives, blinks) snap instead of sliding across the board.
      if (Math.hypot(x1 - x, y1 - y) < 3) {
        x += (x1 - x) * alpha;
        y += (y1 - y) * alpha;
      }
      hp += (after.hp - hp) * alpha;
      shield += ((after.sh || 0) - shield) * alpha;
      mana += ((after.mn || 0) - mana) * alpha;
    }
    out.set(uid, { unit, frame: fu, x, y, hp, shield, mana });
  }
  return out;
}

/** Index range of events with `from <= t <= to`. */
export function eventRange(model: TraceModel, from: number, to: number): [number, number] {
  return [lowerBound(model.eventTicks, from), upperBound(model.eventTicks, to)];
}

/** Last known board position of a unit at or before `tick` (for effects on the dead). */
export function lastPosition(model: TraceModel, uid: number, tick: number): [number, number] | null {
  for (let k = frameIndex(model, tick); k >= 0; k--) {
    const fu = model.frames[k].get(uid);
    if (fu) return framePos(fu);
  }
  const unit = model.units.get(uid);
  return unit ? boardXY(unit.start_row, unit.start_col) : null;
}

export interface MeterRow {
  uid: number;
  unit: TraceUnit;
  damage: number;
  casts: number;
  kills: number;
  dead: boolean;
}

/** Cumulative damage dealt per unit up to `tick`, heaviest first. */
export function meterAt(model: TraceModel, tick: number): MeterRow[] {
  const rows: MeterRow[] = [];
  for (const [uid, unit] of model.units) {
    const list = model.history.get(uid);
    let sample: [number, number, number, number] | undefined;
    if (list) {
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid][0] <= tick) lo = mid + 1;
        else hi = mid;
      }
      sample = lo > 0 ? list[lo - 1] : undefined;
    }
    const death = model.deathTick.get(uid);
    rows.push({
      uid,
      unit,
      damage: sample?.[1] ?? 0,
      casts: sample?.[2] ?? 0,
      kills: sample?.[3] ?? 0,
      dead: death !== undefined && death <= tick,
    });
  }
  return rows.sort((a, b) => b.damage - a.damage || a.uid - b.uid);
}

export function aliveCounts(model: TraceModel, tick: number): [number, number] {
  const counts: [number, number] = [0, 0];
  const frame = model.frames[frameIndex(model, tick)];
  if (!frame) return counts;
  for (const [uid, fu] of frame) {
    const unit = model.units.get(uid);
    if (unit && fu.hp > 0) counts[unit.team === 1 ? 1 : 0]++;
  }
  return counts;
}
