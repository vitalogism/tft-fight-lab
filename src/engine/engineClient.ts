import { bridgePresent, createFallbackCore, createWasmCore, describeError, type EngineCore } from "./engineCore";
import type { WorkerInitResult, WorkerRequest, WorkerResponse } from "./engine.worker";
import type { BoardPayload, EngineStatus, FightRequest, OptimizeFightResult, SimulateFightResult } from "./types";

/**
 * The studio's one door to combat. Order of preference:
 *   1. Rust WASM inside a worker (the page stays responsive during a 96-trial run);
 *   2. Rust WASM on the main thread, if the bridge cannot start in a worker;
 *   3. the preview fallback engine, only when the bridge is absent or fails to load.
 */
export interface Engine {
  status: EngineStatus;
  simulate(req: FightRequest): Promise<SimulateFightResult>;
  optimize(req: FightRequest): Promise<OptimizeFightResult>;
  validate(board: BoardPayload): Promise<string[]>;
  dispose(): void;
}

const INIT_TIMEOUT_MS = 25_000;

type Outgoing = WorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;

class WorkerLink {
  private readonly worker: Worker;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private nextId = 1;

  constructor() {
    this.worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const entry = this.pending.get(event.data.id);
      if (!entry) return;
      this.pending.delete(event.data.id);
      if (event.data.ok) entry.resolve(event.data.value);
      else entry.reject(new Error(event.data.error));
    };
    this.worker.onerror = (event) => {
      const error = new Error(event.message || "the engine worker stopped unexpectedly");
      for (const entry of this.pending.values()) entry.reject(error);
      this.pending.clear();
    };
  }

  call<T>(message: Outgoing): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.worker.postMessage({ ...message, id });
    });
  }

  terminate(): void {
    this.worker.terminate();
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} did not answer within ${Math.round(ms / 1000)} s`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Let the browser paint the "running" state before a synchronous engine call blocks it. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

function workerEngine(link: WorkerLink, status: EngineStatus): Engine {
  return {
    status,
    simulate: (req) => link.call<SimulateFightResult>({ type: "simulate", req }),
    optimize: (req) => link.call<OptimizeFightResult>({ type: "optimize", req }),
    validate: (board) => link.call<string[]>({ type: "validate", board }),
    dispose: () => link.terminate(),
  };
}

function mainThreadEngine(core: EngineCore, detail?: string): Engine {
  return {
    status: { kind: core.kind, thread: "main", detail },
    simulate: async (req) => {
      await nextPaint();
      return core.simulate(req);
    },
    optimize: async (req) => {
      await nextPaint();
      return core.optimize(req);
    },
    validate: async (board) => core.validate(board),
    dispose: () => undefined,
  };
}

export async function createEngine(schemaText: string): Promise<Engine> {
  let link: WorkerLink | null = null;
  let workerProblem: string | undefined;

  try {
    link = new WorkerLink();
    const result = await withTimeout(
      link.call<WorkerInitResult>({ type: "init", schemaText, docBase: document.baseURI }),
      INIT_TIMEOUT_MS,
      "The engine worker",
    );
    if (result.kind === "wasm") return workerEngine(link, { kind: "wasm", thread: "worker" });
    if (!result.bridgeFailed) return workerEngine(link, { kind: "fallback", thread: "worker", detail: result.detail });
    workerProblem = result.detail;
  } catch (error) {
    workerProblem = describeError(error);
    link?.terminate();
    link = null;
  }

  // The bridge exists but would not start in a worker (or the worker itself failed): try the page.
  if (bridgePresent()) {
    try {
      const core = await createWasmCore(schemaText);
      link?.terminate();
      return mainThreadEngine(core);
    } catch (error) {
      workerProblem = describeError(error);
    }
  }

  const detail = workerProblem ? `Rust WASM could not start: ${workerProblem}` : "The Rust WASM engine is not part of this build.";
  if (link) return workerEngine(link, { kind: "fallback", thread: "worker", detail });
  return mainThreadEngine(createFallbackCore(schemaText), detail);
}
