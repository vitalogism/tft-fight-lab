import type { GameSchema } from "../data/schema";
import { FallbackEngine } from "./fallbackEngine";
import type {
  BoardPayload,
  EngineKind,
  FightRequest,
  OptimizeFightResult,
  SimulateFightResult,
  WasmBridgeModule,
} from "./types";

/** One engine instance, on whichever thread it lives. Calls are synchronous. */
export interface EngineCore {
  kind: EngineKind;
  simulate(req: FightRequest): SimulateFightResult;
  optimize(req: FightRequest): OptimizeFightResult;
  validate(board: BoardPayload): string[];
}

/**
 * `wasmBridge.ts` is owned by the WASM build and may not exist in a checkout. A glob import
 * resolves to an empty map when the file is absent and to a lazily bundled chunk when it is
 * present, so the app builds either way.
 */
const bridgeLoaders = import.meta.glob<WasmBridgeModule>("./wasmBridge.ts");

export function bridgePresent(): boolean {
  return Object.keys(bridgeLoaders).length > 0;
}

function parseResult<T>(text: string, what: string): T {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${what} returned something that is not JSON: ${text.slice(0, 160)}`);
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const error = (value as { error?: unknown }).error;
    if (typeof error === "string" && error) throw new Error(error);
  }
  return value as T;
}

/** `validateBoardWasm` answers with JSON; accept the plausible shapes and reduce to messages. */
export function parseValidation(text: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    const trimmed = text.trim();
    return trimmed && trimmed.toLowerCase() !== "ok" ? [trimmed] : [];
  }
  if (value == null || value === true) return [];
  if (typeof value === "string") return value && value.toLowerCase() !== "ok" ? [value] : [];
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "object") {
    const v = value as { ok?: unknown; valid?: unknown; errors?: unknown; error?: unknown; message?: unknown };
    if (Array.isArray(v.errors) && v.errors.length > 0) return v.errors.map(String);
    if (typeof v.error === "string" && v.error) return [v.error];
    if (v.ok === false || v.valid === false) return [typeof v.message === "string" && v.message ? v.message : "Board rejected by the engine"];
  }
  return [];
}

function normalizeOptimizeResult(result: OptimizeFightResult): OptimizeFightResult {
  return {
    ...result,
    suggestions: (result.suggestions ?? []).map((suggestion) => {
      const rawCat = suggestion.category as string;
      const category = rawCat === "item" ? "items" : suggestion.category;
      const moves = (suggestion.moves ?? []).map((move) => {
        const rawKind = move.kind as string;
        return rawKind === "upgrade" ? { ...move, kind: "star" as const } : move;
      });
      return { ...suggestion, category, moves };
    }),
  };
}

export async function createWasmCore(schemaText: string): Promise<EngineCore> {
  const loader = bridgeLoaders["./wasmBridge.ts"];
  if (!loader) throw new Error("wasmBridge is not part of this build");
  const bridge = await loader();
  await bridge.initWasmEngine(schemaText);
  const json = (board: BoardPayload) => JSON.stringify(board);
  return {
    kind: "wasm",
    simulate: (req) =>
      parseResult<SimulateFightResult>(
        bridge.simulateFightWasm(json(req.boardA), json(req.boardB), req.trials, req.seed, req.stage),
        "simulateFightWasm",
      ),
    optimize: (req) =>
      normalizeOptimizeResult(
        parseResult<OptimizeFightResult>(
          bridge.optimizeFightWasm(json(req.boardA), json(req.boardB), req.trials, req.seed, req.stage),
          "optimizeFightWasm",
        ),
      ),
    validate: (board) => parseValidation(bridge.validateBoardWasm(json(board))),
  };
}

export function createFallbackCore(schemaText: string): EngineCore {
  const engine = new FallbackEngine(JSON.parse(schemaText) as GameSchema);
  return {
    kind: "fallback",
    simulate: (req) => engine.simulate(req),
    optimize: (req) => engine.optimize(req),
    validate: (board) => engine.validate(board),
  };
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
