import { ArrowUpDown, CircleHelp, Link2, Redo2, RefreshCw, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { NASHMAX } from "./brand";
import { RiotNotice, SiteBrand, SiteMenu } from "./components/Brand";
import { CaptureStage, type CaptureHandle } from "./components/CaptureStage";
import { Plate, type PlateHandle } from "./components/Plate";
import { PlaysPanel, type OptimizeState } from "./components/PlaysPanel";
import { Kbd, Popover, Segmented, Skeleton } from "./components/primitives";
import { SourceRail, type CaptureInfo, type RailTab } from "./components/SourceRail";
import { DamagePanel, ShortcutList, TeamBar, TraitList, Transport, WinStrip, currentResult, type ExportState, type SimState, type StageMode } from "./components/StagePanels";
import { UnitPanel } from "./components/UnitPanel";
import { INGAME_QUAD, autoFitQuad, pickDetections, readBoard, type DetectScope, type Detection, type DetectionResult, type Quad } from "./cv/boardDetector";
import { buildSampleFights, type SampleFight } from "./data/sampleFights";
import { useFightFeed } from "./data/fightFeed";
import { PATCH_LABEL, loadGameData, type GameData } from "./data/schema";
import { createEngine, type Engine } from "./engine/engineClient";
import { describeError } from "./engine/engineCore";
import type { BoardPayload, ProPreset, Suggestion } from "./engine/types";
import { ARENA_HEXES, hexPoints, type Team } from "./lib/hex";
import { HEX_R, PLATE_H, PLATE_W, plateXY } from "./lib/plate";
import { decodeFight, shareUrl } from "./lib/share";
import { downloadBlob, exportReplayGif } from "./replay/exportGif";
import { sharedIcons } from "./replay/iconCache";
import { Playback } from "./replay/playback";
import { buildTraceModel, type TraceModel } from "./replay/traceModel";
import { confKey, emptyBoard, fightReducer, initialState, normalizeBoard, type Selection } from "./state/store";

const TRIALS = 96;
const SCAN_TRIALS = 24;
const BASE_SEED = 1901;

type Boot = { phase: "loading" } | { phase: "error"; message: string } | { phase: "ready"; data: GameData };
type RightTab = "plays" | "unit" | "damage";

export default function App() {
  const [boot, setBoot] = useState<Boot>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setBoot({ phase: "loading" });
    loadGameData().then(
      (data) => !cancelled && setBoot({ phase: "ready", data }),
      (error) => !cancelled && setBoot({ phase: "error", message: describeError(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (boot.phase !== "ready") return <BootScreen boot={boot} onRetry={() => setAttempt((n) => n + 1)} />;
  return <Studio data={boot.data} />;
}

/* ------------------------------------------------------------------ boot */

function BootScreen({ boot, onRetry }: { boot: Boot; onRetry: () => void }) {
  return (
    <div className="app">
      <header className="masthead">
        <Wordmark />
        <span className="masthead-title">
          {boot.phase === "error" ? (NASHMAX ? "Could not open the solver" : "Could not open the lab") : NASHMAX ? "Starting the positioning solver" : "Setting up the drafting table"}
        </span>
        <span className={`engine-chip ${boot.phase === "error" ? "is-error" : "is-pending"}`}>
          <span className="engine-dot" aria-hidden="true" />
          {boot.phase === "error" ? "Engine: not started" : "Engine: starting"}
        </span>
      </header>
      <main className="workspace is-booting" aria-busy={boot.phase === "loading"}>
        <aside className="rail rail-left">{boot.phase === "loading" && <Skeleton lines={9} />}</aside>
        <section className="stage">
          {boot.phase === "error" ? (
            <div className="boot-error" role="alert">
              <h1 className="serif-title">The Set 19 data did not load</h1>
              <p>
                The lab needs <code>data/set19_schema.json</code> next to the page. The request failed with: {boot.message}.
              </p>
              <button type="button" className="btn btn-brass" onClick={onRetry}>
                <RefreshCw size={15} aria-hidden="true" /> Try again
              </button>
            </div>
          ) : (
            <>
              <div className="winstrip is-empty is-busy" role="status">
                <div className="win-mid">
                  <p className="verdict tone-plain">Loading Set 19 champions, items and traits…</p>
                </div>
                <div className="win-bar" style={{ "--share": 0.5 } as React.CSSProperties}>
                  <span className="win-fill" />
                  <span className="win-progress" />
                </div>
              </div>
              <div className="plate-wrap">
                <div className="plate is-board is-skeleton">
                  <svg className="plate-svg" viewBox={`0 0 ${PLATE_W.toFixed(1)} ${PLATE_H.toFixed(1)}`} aria-hidden="true">
                    <g className="hexes">
                      {ARENA_HEXES.map((hex) => {
                        const [x, y] = plateXY(hex.row, hex.col);
                        return <polygon key={`${hex.row}:${hex.col}`} className={`hex team-${hex.team}`} points={hexPoints(x, y, HEX_R * 0.93)} style={{ animationDelay: `${(hex.row + hex.col) * 45}ms` }} />;
                      })}
                    </g>
                  </svg>
                </div>
              </div>
            </>
          )}
        </section>
        <aside className="rail rail-right">{boot.phase === "loading" && <Skeleton lines={7} />}</aside>
      </main>
    </div>
  );
}

function Wordmark() {
  if (NASHMAX) return <SiteBrand />;
  return (
    <span className="wordmark">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <polygon points={hexPoints(12, 12, 10.5)} className="mark-hex" />
        <path d="M7.5 15.5 L12 8 L16.5 15.5" className="mark-arrow" />
      </svg>
      <span className="wordmark-name">Fight Lab</span>
      <span className="wordmark-set">TFT Set 19 · {PATCH_LABEL}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ studio */

function Studio({ data: baseData }: { data: GameData }) {
  // Pro fights can stream in from the NashMax fight feed; everything below sees one live list.
  const feed = useFightFeed(baseData.presets);
  const data = useMemo(() => ({ ...baseData, presets: feed.presets }), [baseData, feed.presets]);
  const [fight, dispatch] = useReducer(fightReducer, undefined, initialState);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [mode, setMode] = useState<StageMode>("board");
  const [railTab, setRailTab] = useState<RailTab>("fights");
  const [rightTab, setRightTab] = useState<RightTab>("plays");
  const [seed, setSeed] = useState(BASE_SEED);
  const [sim, setSim] = useState<SimState>({ status: "idle" });
  const [model, setModel] = useState<TraceModel | null>(null);
  const [optimize, setOptimize] = useState<OptimizeState>({ status: "idle" });
  const [hovered, setHovered] = useState<Suggestion | null>(null);
  const [pinned, setPinned] = useState<Suggestion | null>(null);
  const [appliedId, setAppliedId] = useState<string | null>(null);
  const [before, setBefore] = useState<{ rate: number; model: TraceModel } | null>(null);
  const [focusUid, setFocusUid] = useState<number | null>(null);
  const [paletteTeam, setPaletteTeam] = useState<Team>(0);
  const [odds, setOdds] = useState<Record<string, number>>({});
  const [scan, setScan] = useState({ done: 0, total: 0, active: false });
  const [exporting, setExporting] = useState<ExportState>({ busy: false, progress: 0, error: null });
  const [toast, setToast] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [dropping, setDropping] = useState(false);

  const [capture, setCapture] = useState<CaptureInfo | null>(null);
  const [quad, setQuad] = useState<Quad>(INGAME_QUAD);
  const [scope, setScope] = useState<DetectScope>("both");
  const [sensitivity, setSensitivity] = useState(0.5);
  const [captureBusy, setCaptureBusy] = useState<null | { label: string; progress: number | null }>(null);
  const [detections, setDetections] = useState<Detection[]>([]);
  const [captureNote, setCaptureNote] = useState<string | null>(null);

  const playback = useMemo(() => new Playback(), []);
  const samples = useMemo(() => buildSampleFights(data), [data]);
  const plate = useRef<PlateHandle>(null);
  const captureStage = useRef<CaptureHandle>(null);
  const paletteSearch = useRef<HTMLInputElement>(null);
  const helpButton = useRef<HTMLButtonElement>(null);
  const readings = useRef<DetectionResult | null>(null);
  const autoplay = useRef(false);
  const exportAbort = useRef<AbortController | null>(null);
  const optimizedKey = useRef<string | null>(null);

  const preset = useMemo(
    () => (fight.source.kind === "preset" || fight.source.kind === "shared" ? (data.presets.find((p) => p.id === fight.source.presetId) ?? null) : null),
    [fight.source, data.presets],
  );
  const baseNames: [string, string] = [preset?.team_a_name || "Your board", preset?.team_b_name || "Opponent"];
  const names: [string, string] = fight.swapped ? [baseNames[1], baseNames[0]] : baseNames;
  const fightKey = useMemo(() => JSON.stringify([fight.boards, fight.stage]), [fight.boards, fight.stage]);
  const bothFielded = fight.boards[0].units.length > 0 && fight.boards[1].units.length > 0;

  const say = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((current) => (current === text ? null : current)), 2600);
  }, []);

  /* ---------------- engine */

  useEffect(() => {
    let cancelled = false;
    let created: Engine | null = null;
    createEngine(data.schemaText).then(
      (instance) => {
        if (cancelled) instance.dispose();
        else {
          created = instance;
          setEngine(instance);
        }
      },
      (error) => !cancelled && setEngineError(describeError(error)),
    );
    return () => {
      cancelled = true;
      created?.dispose();
    };
  }, [data]);

  /* ---------------- loading fights */

  const resetAnalysis = useCallback(() => {
    setOptimize({ status: "idle" });
    optimizedKey.current = null;
    setHovered(null);
    setPinned(null);
    setAppliedId(null);
    setBefore(null);
    setSeed(BASE_SEED);
    playback.pause();
  }, [playback]);

  const loadPreset = useCallback(
    (p: ProPreset) => {
      resetAnalysis();
      setDetections([]);
      dispatch({ type: "load", boards: [p.board_a, p.board_b], stage: p.stage_num, source: { kind: "preset", presetId: p.id, label: p.title } });
      setMode("board");
    },
    [resetAnalysis],
  );

  const loadSample = useCallback(
    (s: SampleFight) => {
      resetAnalysis();
      setDetections([]);
      dispatch({ type: "load", boards: [s.boardA, s.boardB], stage: s.stage, source: { kind: "sample", presetId: s.id, label: s.title } });
      setMode("board");
    },
    [resetAnalysis],
  );

  const loadFromHash = useCallback((): boolean => {
    if (!window.location.hash.includes("f=")) return false;
    try {
      const shared = decodeFight(window.location.hash);
      if (!shared) return false;
      resetAnalysis();
      const linked = shared.presetId ? data.presets.find((p) => p.id === shared.presetId) : undefined;
      // A shared preset link may carry edits or swapped sides; keep VOD verdict when untouched.
      const sharedNorm = JSON.stringify([normalizeBoard(shared.boardA), normalizeBoard(shared.boardB)]);
      const matchesOriginal = !!linked && sharedNorm === JSON.stringify([normalizeBoard(linked.board_a), normalizeBoard(linked.board_b)]);
      const matchesSwapped = !!linked && sharedNorm === JSON.stringify([normalizeBoard(linked.board_b), normalizeBoard(linked.board_a)]);
      const untouched = !linked || matchesOriginal || matchesSwapped;
      dispatch({
        type: "load",
        boards: [shared.boardA, shared.boardB],
        stage: shared.stage,
        source: { kind: "shared", presetId: linked?.id, label: linked ? linked.title : "Shared fight" },
        pristine: untouched,
        swapped: matchesSwapped,
      });
      setMode("board");
      return true;
    } catch (error) {
      say(`That share link could not be read: ${describeError(error)}`);
      return false;
    }
  }, [data.presets, resetAnalysis, say]);

  useEffect(() => {
    if (loadFromHash()) return;
    if (data.presets.length > 0) loadPreset(data.presets[0]);
    else if (samples.length > 0) loadSample(samples[0]);
    // First paint only: later loads are user actions.
  }, []);

  useEffect(() => {
    const onHash = () => void loadFromHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [loadFromHash]);

  /* ---------------- simulation: every board change re-runs 96 trials */

  useEffect(() => {
    if (!engine) return;
    if (!bothFielded) {
      setSim({ status: "idle" });
      setModel(null);
      playback.setModel(null);
      return;
    }
    let cancelled = false;
    setSim((current) => ({ status: "running", previous: currentResult(current) }));
    const timer = window.setTimeout(async () => {
      try {
        const [errorsA, errorsB] = await Promise.all([engine.validate(fight.boards[0]), engine.validate(fight.boards[1])]);
        if (cancelled) return;
        const problems = [...errorsA.map((e) => `${names[0]}: ${e}`), ...errorsB.map((e) => `${names[1]}: ${e}`)];
        if (problems.length > 0) throw new Error(problems.join(" · "));
        const result = await engine.simulate({ boardA: fight.boards[0], boardB: fight.boards[1], trials: TRIALS, seed, stage: fight.stage });
        if (cancelled) return;
        const nextModel = result.trace?.frames?.length ? buildTraceModel(result.trace) : null;
        if (nextModel) void sharedIcons.preload([...nextModel.units.values()].map((u) => data.champIcon(u.champion_id)));
        setSim({ status: "done", result });
        setModel(nextModel);
        const play = autoplay.current && nextModel !== null;
        autoplay.current = false;
        playback.setModel(nextModel, play);
        if (play) setMode("replay");
        if (preset && fight.pristine) {
          const originalRateA = fight.swapped ? 1 - result.win_rate_a : result.win_rate_a;
          setOdds((current) => ({ ...current, [preset.id]: originalRateA }));
        }
      } catch (error) {
        if (!cancelled) setSim((current) => ({ status: "error", message: describeError(error), previous: currentResult(current) }));
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // `names`, `preset` and `fight.pristine` ride along with the fight they describe.
  }, [engine, fightKey, seed]);

  /* ---------------- counterfactual search */

  const runOptimize = useCallback(
    async (boardsOverride?: [BoardPayload, BoardPayload]) => {
      const boards = boardsOverride ?? fight.boards;
      if (!engine || boards[0].units.length === 0 || boards[1].units.length === 0) return;
      setRightTab("plays");
      setHovered(null);
      setPinned(null);
      setAppliedId(null);
      setOptimize({ status: "running" });
      const key = JSON.stringify([boards, fight.stage]);
      try {
        const result = await engine.optimize({ boardA: boards[0], boardB: boards[1], trials: TRIALS, seed, stage: fight.stage });
        optimizedKey.current = key;
        setOptimize({ status: "done", result, stale: false });
      } catch (error) {
        setOptimize({ status: "error", message: describeError(error) });
      }
    },
    [engine, fight.boards, fight.stage, seed],
  );

  const swapSides = useCallback(
    (andOptimize = false) => {
      const nextBoards: [BoardPayload, BoardPayload] = [fight.boards[1], fight.boards[0]];
      setHovered(null);
      setPinned(null);
      setAppliedId(null);
      setBefore(null);
      if (!andOptimize) {
        setOptimize({ status: "idle" });
        optimizedKey.current = null;
      }
      dispatch({ type: "swapSides" });
      say(`Swapped boards — now optimizing ${names[1]}`);
      if (andOptimize) {
        void runOptimize(nextBoards);
      }
    },
    [fight.boards, names, runOptimize, say],
  );

  useEffect(() => {
    setOptimize((current) => (current.status === "done" ? { ...current, stale: optimizedKey.current !== fightKey } : current));
    if (optimizedKey.current !== fightKey) {
      setHovered(null);
      setPinned(null);
    }
  }, [fightKey]);

  const applySuggestion = useCallback(
    (suggestion: Suggestion) => {
      const result = currentResult(sim);
      if (result && model) setBefore({ rate: result.win_rate_a, model });
      setHovered(null);
      setPinned(null);
      setAppliedId(suggestion.id);
      autoplay.current = true;
      setMode("board");
      dispatch({ type: "board", team: 0, board: suggestion.board_a });
    },
    [sim, model],
  );

  const liveOptimize = optimize.status === "done" && !optimize.stale;
  const preview = liveOptimize ? (hovered ?? pinned) : null;

  /* ---------------- pro preset odds (for the "upsets" filter and the list's odds bars) */

  const scanToken = useRef(0);
  const startScan = useCallback(() => {
    if (!engine || data.presets.length === 0) return;
    const token = ++scanToken.current;
    const queue = data.presets.filter((p) => odds[p.id] === undefined);
    if (queue.length === 0) return;
    setScan({ done: data.presets.length - queue.length, total: data.presets.length, active: true });
    void (async () => {
      for (const p of queue) {
        if (scanToken.current !== token) return;
        try {
          const result = await engine.simulate({ boardA: p.board_a, boardB: p.board_b, trials: SCAN_TRIALS, seed: BASE_SEED, stage: p.stage_num });
          if (scanToken.current !== token) return;
          setOdds((current) => (current[p.id] === undefined ? { ...current, [p.id]: result.win_rate_a } : current));
        } catch {
          /* A preset the engine rejects simply stays without odds. */
        }
        setScan((current) => ({ ...current, done: Math.min(current.total, current.done + 1) }));
        // On the main thread, leave room for input between runs.
        if (engine.status.thread === "main") await new Promise((resolve) => setTimeout(resolve, 60));
      }
      setScan((current) => ({ ...current, active: false }));
    })();
  }, [engine, data.presets, odds]);

  useEffect(() => {
    // In a worker the scan costs the page nothing, so run it up front.
    if (engine?.status.thread === "worker") startScan();
    return () => {
      scanToken.current++;
    };
    // Only when the engine becomes available.
  }, [engine]);

  useEffect(() => {
    if (!feed.latest) return;
    say(`New fight · ${feed.latest.title}`);
    if (engine?.status.thread === "worker") startScan();
    // A new fight from the feed: announce it and give it odds like the rest.
  }, [feed.latest]);

  /* ---------------- capture: paste, drop, open */

  const openFiles = useCallback(
    (files: FileList | File[]) => {
      const file = [...files].find((f) => f.type.startsWith("image/") || f.type.startsWith("video/"));
      if (!file) {
        say("That file is not an image or a video clip.");
        return;
      }
      const url = URL.createObjectURL(file);
      const name = file.name || (file.type.startsWith("image/") ? "Pasted screenshot" : "Clip");
      const adopt = (info: CaptureInfo) => {
        setCapture((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return info;
        });
        readings.current = null;
        setDetections([]);
        setCaptureNote(null);
        setQuad(INGAME_QUAD);
        setRailTab("capture");
        setMode("capture");
        playback.pause();
      };
      if (file.type.startsWith("image/")) {
        const probe = new Image();
        probe.onload = () => adopt({ kind: "image", url, name, width: probe.naturalWidth, height: probe.naturalHeight });
        probe.onerror = () => {
          URL.revokeObjectURL(url);
          say("That image could not be decoded.");
        };
        probe.src = url;
      } else {
        const probe = document.createElement("video");
        probe.preload = "metadata";
        probe.onloadedmetadata = () => adopt({ kind: "video", url, name, width: probe.videoWidth || 1920, height: probe.videoHeight || 1080 });
        probe.onerror = () => {
          URL.revokeObjectURL(url);
          say("This browser cannot play that clip. MP4 (H.264) and WebM work best.");
        };
        probe.src = url;
      }
    },
    [playback, say],
  );

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.some((f) => f.type.startsWith("image/"))) {
        event.preventDefault();
        openFiles(files);
      }
    };
    let depth = 0;
    const hasFiles = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes("Files");
    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth++;
      setDropping(true);
    };
    const onLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDropping(false);
    };
    const onOver = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDropping(false);
      if (event.dataTransfer?.files.length) openFiles(event.dataTransfer.files);
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [openFiles]);

  const applyDetections = useCallback(
    (result: DetectionResult, sense: number, which: DetectScope, label: string) => {
      const found = pickDetections(result, sense, which);
      const boards: [BoardPayload, BoardPayload] = [which === "theirs" ? fight.boards[0] : emptyBoard(), which === "mine" ? fight.boards[1] : emptyBoard()];
      const confidence: Record<string, number> = {};
      for (const [key, value] of Object.entries(fight.confidence)) {
        if ((which === "theirs" && key.startsWith("0:")) || (which === "mine" && key.startsWith("1:"))) confidence[key] = value;
      }
      for (const d of found) {
        boards[d.team] = { ...boards[d.team], units: [...boards[d.team].units, { champion_id: d.championId, slot: d.slot, star: d.star, items: d.items.slice(0, 3) }] };
        confidence[confKey(d.team, d.slot)] = d.confidence;
      }
      setDetections(found);
      resetAnalysis();
      dispatch({ type: "load", boards, stage: fight.stage, source: { kind: "capture", label }, confidence, keepHistory: true });
      const unsure = found.filter((d) => d.confidence < 0.6).length;
      setCaptureNote(found.length === 0 ? "No units found. Check the grid, or raise sensitivity." : `${found.length} unit${found.length === 1 ? "" : "s"} read${unsure > 0 ? `, ${unsure} to check` : ""}.`);
    },
    [fight.boards, fight.confidence, fight.stage, resetAnalysis],
  );

  const runDetect = useCallback(async () => {
    if (!capture || !data.bank) return;
    setCaptureBusy({ label: "Reading hexes…", progress: null });
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    try {
      const frame = captureStage.current?.getFrame();
      if (!frame) throw new Error("the frame is not ready yet");
      const result = readBoard(frame, quad, data.bank);
      readings.current = result;
      applyDetections(result, sensitivity, scope, capture.name);
    } catch (error) {
      setCaptureNote(`Detection failed: ${describeError(error)}`);
    } finally {
      setCaptureBusy(null);
    }
  }, [capture, data.bank, quad, sensitivity, scope, applyDetections]);

  const runAutoFit = useCallback(async () => {
    if (!capture || !data.bank) return;
    setCaptureBusy({ label: "Fitting grid…", progress: 0 });
    try {
      const frame = captureStage.current?.getFrame();
      if (!frame) throw new Error("the frame is not ready yet");
      const fitted = await autoFitQuad(frame, quad, data.bank, (progress) => setCaptureBusy({ label: "Fitting grid…", progress }));
      setQuad(fitted.quad);
      setCaptureNote(fitted.improved ? "Grid adjusted to the strongest portrait matches." : "The grid was already at its best fit.");
    } catch (error) {
      setCaptureNote(`Auto-fit failed: ${describeError(error)}`);
    } finally {
      setCaptureBusy(null);
    }
  }, [capture, data.bank, quad]);

  const changeSensitivity = (value: number) => {
    setSensitivity(value);
    if (readings.current && capture) applyDetections(readings.current, value, scope, capture.name);
  };

  const clearCapture = () => {
    setCapture((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
    });
    readings.current = null;
    setDetections([]);
    setCaptureNote(null);
    if (mode === "capture") setMode("board");
  };

  /* ---------------- share and export */

  const copyShareLink = useCallback(async () => {
    const url = shareUrl({ boardA: fight.boards[0], boardB: fight.boards[1], stage: fight.stage, presetId: preset?.id ?? null });
    window.history.replaceState(null, "", url);
    try {
      await navigator.clipboard.writeText(url);
      say("Share link copied");
    } catch {
      say("Link is in the address bar. Copy it from there.");
    }
  }, [fight.boards, fight.stage, preset, say]);

  const exportGif = useCallback(
    async (kind: "replay" | "split") => {
      const result = currentResult(sim);
      if (!model || !result || exporting.busy) return;
      const controller = new AbortController();
      exportAbort.current = controller;
      setExporting({ busy: true, progress: 0, error: null });
      try {
        const panels =
          kind === "split" && before
            ? [
                { model: before.model, label: "Before", winRate: before.rate },
                { model, label: "After", winRate: result.win_rate_a },
              ]
            : [{ model, label: "", winRate: result.win_rate_a }];
        const blob = await exportReplayGif({
          panels,
          title: fight.source.label,
          names,
          engineLabel: engine?.status.kind === "wasm" ? `Rust WASM combat sim · Patch ${PATCH_LABEL}` : "Preview engine (approximate)",
          icons: sharedIcons,
          champIcon: data.champIcon,
          signal: controller.signal,
          onProgress: (progress) => setExporting((current) => (current.busy ? { ...current, progress } : current)),
        });
        downloadBlob(blob, `${NASHMAX ? "nashmax" : "fight-lab"}-${kind === "split" ? "before-after" : "replay"}-${Date.now().toString(36)}.gif`);
        setExporting({ busy: false, progress: 1, error: null });
        say(`GIF saved (${(blob.size / 1024 / 1024).toFixed(1)} MB)`);
      } catch (error) {
        const cancelled = error instanceof DOMException && error.name === "AbortError";
        setExporting({ busy: false, progress: 0, error: cancelled ? null : `The GIF could not be made: ${describeError(error)}` });
      }
    },
    // `names` is derived from the preset on every render.
    [sim, model, before, exporting.busy, fight.source.label, engine, data, say],
  );

  /* ---------------- selection and keyboard */

  const activateHex = useCallback((selection: Selection) => {
    dispatch({ type: "select", selection });
    setRightTab("unit");
  }, []);

  const changeMode = useCallback(
    (next: StageMode) => {
      if (next !== "replay") playback.pause();
      setMode(next);
    },
    [playback],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      const command = event.metaKey || event.ctrlKey;
      if (command && event.key.toLowerCase() === "z" && !typing) {
        event.preventDefault();
        dispatch({ type: event.shiftKey ? "redo" : "undo" });
        return;
      }
      if (command || event.altKey || typing) return;
      const key = event.key.toLowerCase();
      if (key === " ") {
        // A control that holds keyboard focus keeps its own Space; mouse clicks hand focus
        // back to the page (see the click listener below), so Space is play / pause otherwise.
        if (target && (target.tagName === "BUTTON" || target.tagName === "A" || target.tagName === "SUMMARY" || target.getAttribute("role") === "slider")) return;
        if (!playback.model) return;
        event.preventDefault();
        if (mode !== "replay") setMode("replay");
        playback.toggle();
      } else if (key === "r") {
        setSeed((s) => s + 1);
        say("Re-simulating with a fresh seed");
      } else if (key === "o") {
        void runOptimize();
      } else if (key === "s") {
        swapSides(false);
      } else if (key === "m") {
        dispatch({ type: "mirror", team: 0 });
      } else if (key === "b") {
        changeMode(mode === "replay" ? "board" : playback.model ? "replay" : "board");
      } else if (key === "g") {
        void exportGif("replay");
      } else if (key === "/") {
        event.preventDefault();
        dispatch({ type: "select", selection: null });
        setRightTab("unit");
        window.setTimeout(() => paletteSearch.current?.focus(), 0);
      } else if (key === "," || key === ".") {
        if (playback.model && mode === "replay") playback.step(key === "," ? -1 : 1);
      } else if (key === "?") {
        setHelpOpen((open) => !open);
      }
    };
    // Pointer clicks should not leave a button holding focus, or it would swallow the
    // single-key shortcuts. Keyboard activation (detail 0) keeps focus where it is.
    const onClick = (event: MouseEvent) => {
      if (event.detail === 0) return;
      const control = (event.target as Element | null)?.closest?.("button, a");
      if (control instanceof HTMLElement && document.activeElement === control) control.blur();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("click", onClick);
    };
  }, [mode, playback, runOptimize, swapSides, exportGif, changeMode, say]);

  const beginPaletteDrag = (championId: number, event: ReactPointerEvent) => {
    if (mode !== "board") setMode("board");
    plate.current?.beginPaletteDrag(championId, event);
  };

  /* ---------------- render */

  const result = currentResult(sim);
  const engineKind = engine?.status.kind;
  const plateMode: "board" | "replay" = mode === "replay" && model ? "replay" : "board";

  return (
    <div className="app">
      <header className="masthead">
        <Wordmark />
        <div className="masthead-fight">
          <h1 className="masthead-title" title={fight.source.label}>
            {fight.source.label}
          </h1>
          {!fight.pristine && fight.source.kind !== "blank" && <span className="edited-mark">edited</span>}
          <div className="stage-pick">
            <span aria-hidden="true">Stage</span>
            <Segmented
              label="Stage"
              className="stage-seg"
              value={fight.stage}
              onChange={(stage) => dispatch({ type: "stage", stage })}
              options={[2, 3, 4, 5, 6, 7].map((n) => ({ value: n, label: String(n) }))}
            />
          </div>
        </div>
        <div className="masthead-tools">
          <span
            className={`engine-chip ${engineKind === "wasm" ? "is-wasm" : engineKind === "fallback" ? "is-fallback" : engineError ? "is-error" : "is-pending"}`}
            title={
              engineKind === "wasm"
                ? `Exact Rust combat engine compiled to WebAssembly, running ${engine?.status.thread === "worker" ? "in a worker" : "on the page"}.`
                : (engine?.status.detail ?? engineError ?? "Starting the combat engine")
            }
          >
            <span className="engine-dot" aria-hidden="true" />
            <span className="chip-long">
              {engineKind === "wasm" ? `Engine: Rust WASM · Patch ${PATCH_LABEL}` : engineKind === "fallback" ? "Engine: preview fallback · approximate" : engineError ? "Engine failed to start" : "Engine: starting"}
            </span>
            <span className="chip-short">{engineKind === "wasm" ? `Rust WASM · ${PATCH_LABEL}` : engineKind === "fallback" ? "Preview engine" : engineError ? "Engine failed" : "Starting"}</span>
          </span>
          <button type="button" className="icon-btn" title="Undo (⌘Z)" aria-label="Undo" disabled={fight.past.length === 0} onClick={() => dispatch({ type: "undo" })}>
            <Undo2 size={16} />
          </button>
          <button type="button" className="icon-btn" title="Redo (⇧⌘Z)" aria-label="Redo" disabled={fight.future.length === 0} onClick={() => dispatch({ type: "redo" })}>
            <Redo2 size={16} />
          </button>
          <button type="button" className="icon-btn" title="Re-simulate with a fresh seed (R)" aria-label="Re-simulate" disabled={!engine || !bothFielded} onClick={() => setSeed((s) => s + 1)}>
            <RefreshCw size={16} className={sim.status === "running" ? "spin" : ""} />
          </button>
          <button
            type="button"
            className="btn btn-quiet masthead-swap"
            title="Swap top and bottom boards to optimize the opponent's side (S)"
            aria-label="Swap boards"
            disabled={plateMode === "replay" || (fight.boards[0].units.length === 0 && fight.boards[1].units.length === 0)}
            onClick={() => swapSides(false)}
          >
            <ArrowUpDown size={14} aria-hidden="true" />
            <span>Swap sides</span>
          </button>
          <button ref={helpButton} type="button" className="icon-btn" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" aria-expanded={helpOpen} onClick={() => setHelpOpen((open) => !open)}>
            <CircleHelp size={16} />
          </button>
          <button type="button" className="btn btn-line" onClick={() => void copyShareLink()} disabled={fight.boards[0].units.length + fight.boards[1].units.length === 0}>
            <Link2 size={15} aria-hidden="true" />
            Copy share link
          </button>
          {NASHMAX && <SiteMenu />}
        </div>
      </header>

      <main className="workspace">
        <SourceRail
          data={data}
          tab={railTab}
          onTab={setRailTab}
          source={fight.source}
          samples={samples}
          odds={odds}
          scan={scan}
          capture={capture}
          captureNote={captureNote}
          boardA={fight.boards[0]}
          yourName={names[0]}
          onPreset={loadPreset}
          onSample={loadSample}
          onFiles={openFiles}
          onClearCapture={clearCapture}
          onShowCapture={() => changeMode("capture")}
          onRequestScan={startScan}
        />

        <section className={`stage mode-${mode}`} aria-label="Fight stage">
          <WinStrip sim={sim} names={names} preset={preset} pristine={fight.pristine} swapped={fight.swapped} ready={!!engine} before={before?.rate ?? null} />

          {sim.status === "error" && (
            <div className="stage-alert" role="alert">
              <strong>Simulation stopped.</strong> {sim.message}
            </div>
          )}

          {mode === "capture" && capture ? (
            <CaptureStage
              ref={captureStage}
              data={data}
              capture={capture}
              quad={quad}
              boards={fight.boards}
              confidence={fight.confidence}
              selection={fight.selection}
              scope={scope}
              sensitivity={sensitivity}
              busy={captureBusy}
              summary={captureNote}
              onQuad={setQuad}
              onScope={setScope}
              onSensitivity={changeSensitivity}
              onDetect={() => void runDetect()}
              onAutoFit={() => void runAutoFit()}
              onSelect={activateHex}
            />
          ) : (
            <>
              <TeamBar data={data} team={1} name={names[1]} board={fight.boards[1]} dispatch={dispatch} onSwap={() => swapSides(false)} disabled={plateMode === "replay"} />
              <div className="plate-wrap">
                <Plate
                  ref={plate}
                  data={data}
                  boards={fight.boards}
                  selection={fight.selection}
                  confidence={fight.confidence}
                  mode={plateMode}
                  preview={preview}
                  playback={playback}
                  focusUid={focusUid}
                  dispatch={dispatch}
                  onActivateHex={activateHex}
                  onTogglePlay={() => playback.toggle()}
                />
                {!bothFielded && plateMode === "board" && (
                  <p className="plate-empty">
                    {fight.boards[0].units.length === 0 && fight.boards[1].units.length === 0
                      ? "Click a hex to place a champion, or pick a fight on the left."
                      : fight.boards[0].units.length === 0
                        ? "Your half is empty. Click a hex in the lower four rows."
                        : "The opponent's half is empty. Click a hex in the upper four rows."}
                  </p>
                )}
              </div>
              <TeamBar data={data} team={0} name={names[0]} board={fight.boards[0]} dispatch={dispatch} disabled={plateMode === "replay"} />
            </>
          )}

          <Transport
            playback={playback}
            mode={mode === "capture" && !capture ? "board" : mode}
            hasCapture={capture !== null}
            hasTrace={model !== null}
            canSplit={before !== null}
            exporting={exporting}
            onMode={changeMode}
            onExport={(kind) => void exportGif(kind)}
            onCancelExport={() => exportAbort.current?.abort()}
          />
        </section>

        <aside className="rail rail-right" aria-label="Analysis">
          <Segmented
            label="Analysis panel"
            className="rail-tabs"
            value={rightTab}
            onChange={setRightTab}
            options={[
              { value: "plays", label: "Winning plays" },
              { value: "unit", label: "Unit" },
              { value: "damage", label: "Damage" },
            ]}
          />
          <div className="rail-body">
            {rightTab === "plays" && (
              <PlaysPanel
                state={optimize}
                canRun={!!engine && bothFielded}
                names={names}
                baseline={result?.win_rate_a ?? null}
                activeId={preview?.id ?? null}
                pinnedId={pinned?.id ?? null}
                appliedId={appliedId}
                onRun={() => void runOptimize()}
                onSwap={() => swapSides(false)}
                onSwapAndOptimize={() => swapSides(true)}
                onHover={setHovered}
                onPin={setPinned}
                onApply={applySuggestion}
              />
            )}
            {rightTab === "unit" && (
              <UnitPanel
                data={data}
                boards={fight.boards}
                selection={fight.selection}
                confidence={fight.confidence}
                detections={detections}
                paletteTeam={paletteTeam}
                searchRef={paletteSearch}
                dispatch={dispatch}
                onPaletteTeam={setPaletteTeam}
                onPaletteDrag={beginPaletteDrag}
              />
            )}
            {rightTab === "damage" && <DamagePanel data={data} sim={result} model={model} playback={playback} mode={plateMode} names={names} onFocus={setFocusUid} />}
          </div>
          <TraitList data={data} board={fight.boards[1]} team={1} title={`${names[1]} traits`} />
        </aside>
      </main>

      {helpOpen && (
        <Popover anchor={helpButton.current} onClose={() => setHelpOpen(false)} label="Keyboard shortcuts" width={330} align="end">
          <div className="help">
            <h2 className="serif-title">Shortcuts</h2>
            <ShortcutList />
            {NASHMAX && <RiotNotice />}
          </div>
        </Popover>
      )}

      {dropping && (
        <div className="drop-veil" aria-hidden="true">
          <p>
            Drop the screenshot or clip to read its board
            <span>
              It never leaves this tab. <Kbd>⌘V</Kbd> works too.
            </span>
          </p>
        </div>
      )}

      <div className="toast-region" role="status" aria-live="polite">
        {toast && <p className="toast">{toast}</p>}
      </div>
    </div>
  );
}
