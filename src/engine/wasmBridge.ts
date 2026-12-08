type FightFunction = (
  boardAJson: string,
  boardBJson: string,
  trials: number,
  seed: bigint,
  stage: number,
) => string;

interface WasmModule {
  default(): Promise<unknown>;
  init_schema(schemaJson: string): string;
  simulate_fight: FightFunction;
  optimize_fight: FightFunction;
  validate_board(boardJson: string): string;
}

let loading: Promise<WasmModule> | undefined;
let engine: WasmModule | undefined;
let loadedSchema: string | undefined;

export async function initWasmEngine(schemaJsonText: string): Promise<void> {
  loading ??= loadWasmModule().catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  const wasm = await loading;
  if (loadedSchema !== schemaJsonText) {
    wasm.init_schema(schemaJsonText);
    loadedSchema = schemaJsonText;
    engine = wasm;
  }
}

async function loadWasmModule(): Promise<WasmModule> {
  const url = new URL("wasm/tft_fight_wasm.js", document.baseURI);
  const wasm: WasmModule = await import(/* @vite-ignore */ url.href);
  await wasm.default();
  return wasm;
}

function requireEngine(): WasmModule {
  if (!engine) {
    throw new Error("Call initWasmEngine before using the Fight Lab engine");
  }
  return engine;
}

function runFight(
  name: "simulate_fight" | "optimize_fight",
  boardAJson: string,
  boardBJson: string,
  trials: number,
  seed: number,
  stage: number,
): string {
  if (!Number.isSafeInteger(seed) || seed < 0) {
    throw new RangeError("seed must be a non-negative safe integer");
  }
  if (!Number.isInteger(trials) || trials < 2 || trials > 0xffff_ffff) {
    throw new RangeError("trials must be an integer between 2 and 4294967295");
  }
  if (!Number.isInteger(stage) || stage < 0 || stage > 0xff) {
    throw new RangeError("stage must be an integer between 0 and 255");
  }
  return requireEngine()[name](boardAJson, boardBJson, trials, BigInt(seed), stage);
}

export function simulateFightWasm(
  boardAJson: string,
  boardBJson: string,
  trials: number,
  seed: number,
  stage: number,
): string {
  return runFight("simulate_fight", boardAJson, boardBJson, trials, seed, stage);
}

export function optimizeFightWasm(
  boardAJson: string,
  boardBJson: string,
  trials: number,
  seed: number,
  stage: number,
): string {
  return runFight("optimize_fight", boardAJson, boardBJson, trials, seed, stage);
}

export function validateBoardWasm(boardJson: string): string {
  return requireEngine().validate_board(boardJson);
}
