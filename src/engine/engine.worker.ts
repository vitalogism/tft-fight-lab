import { bridgePresent, createFallbackCore, createWasmCore, describeError, type EngineCore } from "./engineCore";
import type { BoardPayload, FightRequest } from "./types";

export type WorkerRequest =
  | { id: number; type: "init"; schemaText: string; docBase: string }
  | { id: number; type: "simulate"; req: FightRequest }
  | { id: number; type: "optimize"; req: FightRequest }
  | { id: number; type: "validate"; board: BoardPayload };

export type WorkerResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

export interface WorkerInitResult {
  kind: "wasm" | "fallback";
  /** True when a bridge is bundled but could not start inside the worker. */
  bridgeFailed: boolean;
  detail?: string;
}

interface WorkerScope {
  postMessage(message: WorkerResponse): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  fetch: typeof fetch;
  document?: unknown;
}

const scope = self as unknown as WorkerScope;
let core: EngineCore | null = null;

/**
 * The app is deployed with a relative base, and a bridge written for the page resolves
 * `wasm/...` against the document. Inside a worker the base would be the worker script, so
 * relative fetches are rebased onto the page URL, and `document.baseURI` answers the same.
 */
function adoptPageBase(docBase: string): void {
  const original = scope.fetch.bind(self);
  scope.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === "string" && !/^[a-z][a-z0-9+.-]*:/i.test(input) && !input.startsWith("/")) {
      return original(new URL(input, docBase).href, init);
    }
    return original(input, init);
  };
  if (scope.document === undefined) scope.document = { baseURI: docBase };
}

async function init(schemaText: string, docBase: string): Promise<WorkerInitResult> {
  adoptPageBase(docBase);
  if (bridgePresent()) {
    try {
      core = await createWasmCore(schemaText);
      return { kind: "wasm", bridgeFailed: false };
    } catch (error) {
      core = createFallbackCore(schemaText);
      return { kind: "fallback", bridgeFailed: true, detail: describeError(error) };
    }
  }
  core = createFallbackCore(schemaText);
  return { kind: "fallback", bridgeFailed: false, detail: "The Rust WASM engine is not part of this build." };
}

scope.onmessage = (event) => {
  const message = event.data;
  const reply = (value: unknown) => scope.postMessage({ id: message.id, ok: true, value });
  const fail = (error: unknown) => scope.postMessage({ id: message.id, ok: false, error: describeError(error) });
  try {
    if (message.type === "init") {
      init(message.schemaText, message.docBase).then(reply, fail);
      return;
    }
    if (!core) throw new Error("engine is not initialised");
    if (message.type === "simulate") reply(core.simulate(message.req));
    else if (message.type === "optimize") reply(core.optimize(message.req));
    else reply(core.validate(message.board));
  } catch (error) {
    fail(error);
  }
};
