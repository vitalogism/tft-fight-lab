import type { BoardPayload, BoardUnit, Star, TraitSummonSlot } from "../engine/types";
import { TEAM_SLOTS, mirrorSlot, type Team } from "../lib/hex";

export interface Selection {
  team: Team;
  slot: number;
}

export interface FightSource {
  kind: "preset" | "sample" | "capture" | "shared" | "blank";
  presetId?: string;
  label: string;
}

interface Snapshot {
  boards: [BoardPayload, BoardPayload];
  stage: number;
  confidence: Record<string, number>;
  pristine: boolean;
  swapped: boolean;
}

export interface FightState extends Snapshot {
  source: FightSource;
  selection: Selection | null;
  past: Snapshot[];
  future: Snapshot[];
}

export type FightAction =
  | { type: "load"; boards: [BoardPayload, BoardPayload]; stage: number; source: FightSource; confidence?: Record<string, number>; keepHistory?: boolean; pristine?: boolean; swapped?: boolean }
  | { type: "move"; team: Team; from: number; to: number }
  | { type: "place"; team: Team; slot: number; championId: number }
  | { type: "remove"; team: Team; slot: number }
  | { type: "star"; team: Team; slot: number; star: Star }
  | { type: "addItem"; team: Team; slot: number; itemId: number }
  | { type: "removeItem"; team: Team; slot: number; index: number }
  | { type: "augments"; team: Team; augments: number[] }
  | { type: "level"; team: Team; level: number | undefined }
  | { type: "stage"; stage: number }
  | { type: "mirror"; team: Team }
  | { type: "clear"; team: Team }
  | { type: "swapSides" }
  | { type: "spotlight"; team: Team; slot: number | null }
  | { type: "summon"; team: Team; slot: number; placement: Omit<TraitSummonSlot, "slot"> | null }
  | { type: "board"; team: Team; board: BoardPayload }
  | { type: "confirm"; team: Team; slot: number }
  | { type: "select"; selection: Selection | null }
  | { type: "undo" }
  | { type: "redo" };

const HISTORY_LIMIT = 60;

export const confKey = (team: Team, slot: number) => `${team}:${slot}`;

export function normalizeBoard(board: BoardPayload | undefined | null): BoardPayload {
  const units: BoardUnit[] = [];
  const taken = new Set<number>();
  for (const unit of board?.units ?? []) {
    const slot = Math.trunc(Number(unit.slot));
    if (!(slot >= 0 && slot < TEAM_SLOTS) || taken.has(slot)) continue;
    taken.add(slot);
    units.push({
      champion_id: Number(unit.champion_id),
      slot,
      star: Math.max(1, Math.min(3, Math.trunc(Number(unit.star) || 1))) as Star,
      items: Array.isArray(unit.items) ? unit.items.map(Number).filter(Number.isFinite) : [],
    });
  }
  units.sort((a, b) => a.slot - b.slot);
  const out: BoardPayload = { units, augments: Array.isArray(board?.augments) ? board.augments.map(Number) : [] };
  if (typeof board?.level === "number") out.level = board.level;
  if (board?.trait_summon_slots?.length) out.trait_summon_slots = board.trait_summon_slots.map((s) => ({ ...s }));
  if (board?.choices && Object.keys(board.choices).length > 0) out.choices = { ...board.choices };
  return out;
}

export function emptyBoard(): BoardPayload {
  return { units: [], augments: [] };
}

export function unitAt(board: BoardPayload, slot: number): BoardUnit | undefined {
  return board.units.find((u) => u.slot === slot);
}

export function spotlightOf(board: BoardPayload): number | null {
  const value = board.choices?.spotlight_slot;
  return typeof value === "number" ? value : null;
}

function withChoices(board: BoardPayload, patch: Record<string, unknown>): BoardPayload {
  const choices: Record<string, unknown> = { ...(board.choices ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined) delete choices[key];
    else choices[key] = value;
  }
  const next: BoardPayload = { ...board };
  if (Object.keys(choices).length > 0) next.choices = choices;
  else delete next.choices;
  return next;
}

function remapSlots(board: BoardPayload, map: (slot: number) => number): BoardPayload {
  let next: BoardPayload = {
    ...board,
    units: board.units.map((u) => ({ ...u, slot: map(u.slot) })).sort((a, b) => a.slot - b.slot),
  };
  if (board.trait_summon_slots) next.trait_summon_slots = board.trait_summon_slots.map((s) => ({ ...s, slot: map(s.slot) }));
  const spot = spotlightOf(board);
  if (spot !== null) next = withChoices(next, { spotlight_slot: map(spot) });
  return next;
}

function remapConfidence(confidence: Record<string, number>, team: Team, map: (slot: number) => number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(confidence)) {
    const [t, s] = key.split(":").map(Number);
    out[t === team ? confKey(team, map(s)) : key] = value;
  }
  return out;
}

function dropConfidence(confidence: Record<string, number>, team: Team, slot: number): Record<string, number> {
  const key = confKey(team, slot);
  if (!(key in confidence)) return confidence;
  const out = { ...confidence };
  delete out[key];
  return out;
}

function snapshot(state: FightState): Snapshot {
  return { boards: state.boards, stage: state.stage, confidence: state.confidence, pristine: state.pristine, swapped: state.swapped };
}

/** Commit an edit: push the old state on the undo stack and mark the fight as edited. */
function commit(state: FightState, patch: Partial<Snapshot> & { selection?: Selection | null }): FightState {
  return {
    ...state,
    ...patch,
    pristine: false,
    past: [...state.past.slice(-(HISTORY_LIMIT - 1)), snapshot(state)],
    future: [],
  };
}

function setBoard(state: FightState, team: Team, board: BoardPayload): [BoardPayload, BoardPayload] {
  return team === 0 ? [board, state.boards[1]] : [state.boards[0], board];
}

function editUnit(state: FightState, team: Team, slot: number, edit: (unit: BoardUnit) => BoardUnit): FightState {
  const board = state.boards[team];
  if (!unitAt(board, slot)) return state;
  const next = { ...board, units: board.units.map((u) => (u.slot === slot ? edit(u) : u)) };
  return commit(state, { boards: setBoard(state, team, next), confidence: dropConfidence(state.confidence, team, slot) });
}

export function initialState(): FightState {
  return {
    boards: [emptyBoard(), emptyBoard()],
    stage: 4,
    confidence: {},
    pristine: true,
    swapped: false,
    source: { kind: "blank", label: "Blank board" },
    selection: null,
    past: [],
    future: [],
  };
}

export function fightReducer(state: FightState, action: FightAction): FightState {
  switch (action.type) {
    case "load": {
      const loaded: FightState = {
        ...state,
        boards: [normalizeBoard(action.boards[0]), normalizeBoard(action.boards[1])],
        stage: Math.max(2, Math.min(7, Math.round(action.stage) || 4)),
        confidence: action.confidence ?? {},
        pristine: action.pristine ?? true,
        swapped: action.swapped ?? false,
        source: action.source,
        selection: null,
        past: action.keepHistory ? [...state.past.slice(-(HISTORY_LIMIT - 1)), snapshot(state)] : [],
        future: [],
      };
      return loaded;
    }
    case "move": {
      if (action.from === action.to) return state;
      const board = state.boards[action.team];
      if (!unitAt(board, action.from)) return state;
      const map = (slot: number) => (slot === action.from ? action.to : slot === action.to ? action.from : slot);
      // Whatever sat on the destination (a unit or a reserved summon hex) trades places.
      const next = remapSlots(board, map);
      const selected = state.selection && state.selection.team === action.team ? { team: action.team, slot: map(state.selection.slot) } : state.selection;
      return commit(state, {
        boards: setBoard(state, action.team, next),
        confidence: remapConfidence(state.confidence, action.team, map),
        selection: selected,
      });
    }
    case "place": {
      const board = state.boards[action.team];
      const existing = unitAt(board, action.slot);
      const unit: BoardUnit = existing
        ? { ...existing, champion_id: action.championId }
        : { champion_id: action.championId, slot: action.slot, star: 2, items: [] };
      const units = [...board.units.filter((u) => u.slot !== action.slot), unit].sort((a, b) => a.slot - b.slot);
      const next: BoardPayload = { ...board, units };
      if (board.trait_summon_slots) {
        const summons = board.trait_summon_slots.filter((s) => s.slot !== action.slot);
        if (summons.length) next.trait_summon_slots = summons;
        else delete next.trait_summon_slots;
      }
      return commit(state, {
        boards: setBoard(state, action.team, next),
        confidence: dropConfidence(state.confidence, action.team, action.slot),
        selection: { team: action.team, slot: action.slot },
      });
    }
    case "remove": {
      const board = state.boards[action.team];
      if (!unitAt(board, action.slot)) return state;
      let next: BoardPayload = { ...board, units: board.units.filter((u) => u.slot !== action.slot) };
      if (spotlightOf(board) === action.slot) next = withChoices(next, { spotlight_slot: null });
      return commit(state, {
        boards: setBoard(state, action.team, next),
        confidence: dropConfidence(state.confidence, action.team, action.slot),
      });
    }
    case "star":
      return editUnit(state, action.team, action.slot, (u) => ({ ...u, star: action.star }));
    case "addItem":
      return editUnit(state, action.team, action.slot, (u) => (u.items.length >= 3 ? u : { ...u, items: [...u.items, action.itemId] }));
    case "removeItem":
      return editUnit(state, action.team, action.slot, (u) => ({ ...u, items: u.items.filter((_, i) => i !== action.index) }));
    case "augments":
      return commit(state, { boards: setBoard(state, action.team, { ...state.boards[action.team], augments: action.augments.slice(0, 3) }) });
    case "level": {
      const next: BoardPayload = { ...state.boards[action.team] };
      if (action.level === undefined) delete next.level;
      else next.level = action.level;
      return commit(state, { boards: setBoard(state, action.team, next) });
    }
    case "stage":
      return action.stage === state.stage ? state : commit(state, { stage: action.stage });
    case "mirror":
      if (state.boards[action.team].units.length === 0) return state;
      return commit(state, {
        boards: setBoard(state, action.team, remapSlots(state.boards[action.team], mirrorSlot)),
        confidence: remapConfidence(state.confidence, action.team, mirrorSlot),
        selection: state.selection?.team === action.team ? { team: action.team, slot: mirrorSlot(state.selection.slot) } : state.selection,
      });
    case "clear":
      if (state.boards[action.team].units.length === 0) return state;
      return commit(state, { boards: setBoard(state, action.team, emptyBoard()), selection: null });
    case "swapSides":
      return {
        ...state,
        boards: [state.boards[1], state.boards[0]],
        swapped: !state.swapped,
        confidence: Object.fromEntries(Object.entries(state.confidence).map(([key, value]) => [`${1 - Number(key[0])}${key.slice(1)}`, value])),
        selection: state.selection ? { team: (1 - state.selection.team) as Team, slot: state.selection.slot } : null,
        past: [...state.past.slice(-(HISTORY_LIMIT - 1)), snapshot(state)],
        future: [],
      };
    case "spotlight":
      return commit(state, { boards: setBoard(state, action.team, withChoices(state.boards[action.team], { spotlight_slot: action.slot })) });
    case "summon": {
      const board = state.boards[action.team];
      const others = (board.trait_summon_slots ?? []).filter((s) => s.slot !== action.slot);
      const summons = action.placement ? [...others, { ...action.placement, slot: action.slot }] : others;
      const next: BoardPayload = { ...board };
      if (summons.length) next.trait_summon_slots = summons;
      else delete next.trait_summon_slots;
      return commit(state, { boards: setBoard(state, action.team, next) });
    }
    case "board":
      return commit(state, { boards: setBoard(state, action.team, normalizeBoard(action.board)), selection: null });
    case "confirm":
      return { ...state, confidence: dropConfidence(state.confidence, action.team, action.slot) };
    case "select":
      return { ...state, selection: action.selection };
    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return { ...state, ...previous, past: state.past.slice(0, -1), future: [snapshot(state), ...state.future], selection: null };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      return { ...state, ...next, past: [...state.past, snapshot(state)], future: state.future.slice(1), selection: null };
    }
    default:
      return state;
  }
}

/** First sensible open hex for a new unit: tanks to the front rows, everyone else to the back. */
export function suggestSlot(board: BoardPayload, frontliner: boolean): number | null {
  const taken = new Set(board.units.map((u) => u.slot));
  for (const s of board.trait_summon_slots ?? []) taken.add(s.slot);
  const rows = frontliner ? [0, 1, 2, 3] : [3, 2, 1, 0];
  const cols = [3, 2, 4, 1, 5, 0, 6];
  for (const row of rows) {
    for (const col of cols) {
      const slot = row * 7 + col;
      if (!taken.has(slot)) return slot;
    }
  }
  return null;
}
