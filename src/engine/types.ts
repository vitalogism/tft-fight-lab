/** Wire contract shared by the Rust WASM bridge, the fallback engine and the UI. */

export type Star = 1 | 2 | 3;

export interface BoardUnit {
  champion_id: number;
  /** Team-relative slot: `row * 7 + col`, row 0 = frontline (nearest the centre line). */
  slot: number;
  star: Star;
  items: number[];
}

export interface TraitSummonSlot {
  trait_id: number;
  name: string;
  slot: number;
}

export interface BoardPayload {
  units: BoardUnit[];
  augments: number[];
  level?: number;
  trait_summon_slots?: TraitSummonSlot[];
  choices?: Record<string, unknown>;
}

/* ------------------------------------------------------------------ trace v1 */

export interface TraceRef {
  id: number;
  name: string;
  api_name: string;
}

export interface TraceTeam {
  team: number;
  label: string;
  augments: TraceRef[];
  traits: Array<{ id: number; name: string; count: number; active: boolean }>;
}

export interface TraceUnit {
  uid: number;
  team: number;
  slot: number;
  champion_id: number;
  api_name: string;
  name: string;
  cost: number;
  star: number;
  role: string;
  range: number;
  is_summon: boolean;
  summon_name?: string | null;
  items: TraceRef[];
  max_hp: number;
  max_mana: number;
  start_row: number;
  start_col: number;
  spawn_tick: number;
}

export type UnitState = "idle" | "moving" | "attacking" | "casting" | "channeling" | "stunned" | "untargetable" | "dead";

export interface TraceFrameUnit {
  u: number;
  r: number;
  c: number;
  mr?: number | null;
  mc?: number | null;
  mp?: number;
  hp: number;
  mhp: number;
  sh: number;
  mn: number;
  mmn: number;
  tgt: number;
  st: UnitState | string;
  dmg: number;
  casts: number;
  kills: number;
}

export interface TraceFrame {
  t: number;
  units: TraceFrameUnit[];
}

export type TraceEvent =
  | { t: number; kind: "target"; u: number; tgt: number; reason?: string }
  | { t: number; kind: "move_start"; u: number; from: [number, number]; to: [number, number]; dur: number }
  | { t: number; kind: "move_end"; u: number; r: number; c: number }
  | { t: number; kind: "attack"; u: number; tgt: number; dmg: number; dtype: string; crit: boolean; ranged: boolean }
  | {
      t: number;
      kind: "cast";
      u: number;
      spell: string;
      targets: number[];
      aoe: Array<[number, number]>;
      dmg: number;
      heal: number;
      shield: number;
    }
  | { t: number; kind: "cc"; u: number; tgt: number; cc: string; dur: number }
  | { t: number; kind: "dive"; u: number; from: [number, number]; to: [number, number] }
  | { t: number; kind: "death"; u: number; killer: number; r: number; c: number }
  | { t: number; kind: "summon"; u: number; owner: number; r: number; c: number };

export interface CombatTrace {
  version: number;
  dt: number;
  rows: number;
  cols: number;
  stagger: "even_r" | "odd_r";
  overtime_tick?: number;
  max_ticks?: number;
  stage?: number;
  seed?: number;
  winner_team: number | null;
  total_ticks: number;
  surviving_a?: number;
  surviving_b?: number;
  loser_damage?: number;
  teams?: TraceTeam[];
  units: TraceUnit[];
  frames: TraceFrame[];
  events: TraceEvent[];
}

/* ------------------------------------------------------------------ results */

export interface UnitStat {
  team: 0 | 1;
  slot: number;
  champion_id: number;
  star: number;
  mean_damage: number;
  mean_casts: number;
  survival_rate: number;
}

export interface SimulateFightResult {
  win_rate_a: number;
  wins_a: number;
  wins_b: number;
  ties: number;
  trials: number;
  mean_surv_a: number;
  mean_surv_b: number;
  mean_duration_sec: number;
  unit_stats: UnitStat[];
  trace: CombatTrace;
}

export type SuggestionCategory = "positioning" | "items" | "upgrade";

export interface SuggestionMove {
  kind: "move" | "item" | "star";
  champion_id: number;
  name: string;
  from_slot: number | null;
  to_slot: number | null;
  item_id: number | null;
}

export interface Suggestion {
  id: string;
  category: SuggestionCategory;
  title: string;
  reason: string;
  new_win_rate: number;
  delta_win_rate: number;
  moves: SuggestionMove[];
  board_a: BoardPayload;
}

export interface OptimizeFightResult {
  base_win_rate: number;
  best_win_rate: number;
  candidates_tested: number;
  elapsed_ms: number;
  suggestions: Suggestion[];
}

export interface ProPreset {
  id: string;
  title: string;
  stage: string;
  stage_num: number;
  team_a_name: string;
  team_b_name: string;
  real_winner: "A" | "B";
  is_decisive: boolean;
  vod_url: string;
  notes: string;
  board_a: BoardPayload;
  board_b: BoardPayload;
  /** Set on harvested fights: when the harvest read it, and when it was played (UTC ISO). */
  harvested_at?: string;
  played_at?: string | null;
}

export interface TemplateEntry {
  id: number;
  api_name: string;
  name: string;
  icon: string;
  vec: number[];
}

export interface TemplateBank {
  size: number;
  itemSize?: number;
  champions: Array<TemplateEntry & { cost: number }>;
  items: TemplateEntry[];
}

/** The exact surface `src/engine/wasmBridge.ts` exports once the WASM build is merged. */
export interface WasmBridgeModule {
  initWasmEngine(schemaJsonText: string): Promise<void>;
  simulateFightWasm(boardAJson: string, boardBJson: string, trials: number, seed: number, stage: number): string;
  optimizeFightWasm(boardAJson: string, boardBJson: string, trials: number, seed: number, stage: number): string;
  validateBoardWasm(boardJson: string): string;
}

export type EngineKind = "wasm" | "fallback";

export interface EngineStatus {
  kind: EngineKind;
  /** Where the engine runs: a dedicated worker keeps the studio responsive. */
  thread: "worker" | "main";
  /** Why the Rust engine is not in use, when it is not. */
  detail?: string;
}

export interface FightRequest {
  boardA: BoardPayload;
  boardB: BoardPayload;
  trials: number;
  seed: number;
  stage: number;
}
