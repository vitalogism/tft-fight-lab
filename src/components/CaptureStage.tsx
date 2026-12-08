import { Grid2x2, Pause, Play, RotateCcw, ScanSearch, StepBack, StepForward, Wand2 } from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { INGAME_QUAD, flatQuad, frameFromSource, hexFootprints, type DetectScope, type Frame, type Point, type Quad } from "../cv/boardDetector";
import type { GameData } from "../data/schema";
import type { BoardPayload } from "../engine/types";
import { ARENA_HEXES } from "../lib/hex";
import { confKey, unitAt, type Selection } from "../state/store";
import { ChampIcon } from "./primitives";
import type { CaptureInfo } from "./SourceRail";

export interface CaptureHandle {
  /** Rasterise what is on screen right now (the paused video frame, or the image). */
  getFrame(): Frame | null;
}

interface CaptureStageProps {
  data: GameData;
  capture: CaptureInfo;
  quad: Quad;
  boards: [BoardPayload, BoardPayload];
  confidence: Record<string, number>;
  selection: Selection | null;
  scope: DetectScope;
  sensitivity: number;
  busy: null | { label: string; progress: number | null };
  summary: string | null;
  onQuad: (quad: Quad) => void;
  onScope: (scope: DetectScope) => void;
  onSensitivity: (value: number) => void;
  onDetect: () => void;
  onAutoFit: () => void;
  onSelect: (selection: Selection) => void;
}

type Grab = { kind: "corner"; index: number } | { kind: "body"; last: Point; origin: Point; moved: boolean; hex: Selection | null };

export const CaptureStage = forwardRef<CaptureHandle, CaptureStageProps>(function CaptureStage(
  { data, capture, quad, boards, confidence, selection, scope, sensitivity, busy, summary, onQuad, onScope, onSensitivity, onDetect, onAutoFit, onSelect },
  ref,
) {
  const frameBox = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [grab, setGrab] = useState<Grab | null>(null);
  const quadRef = useRef(quad);
  quadRef.current = quad;
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState({ at: 0, duration: 0 });
  const hasBank = data.bank !== null && (data.bank.champions?.length ?? 0) > 0;

  useImperativeHandle(
    ref,
    () => ({
      getFrame() {
        const element = capture.kind === "video" ? video.current : image.current;
        if (!element) return null;
        video.current?.pause();
        return frameFromSource(element, capture.width, capture.height);
      },
    }),
    [capture],
  );

  useEffect(() => {
    const element = frameBox.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const footprints = useMemo(() => hexFootprints(quad), [quad]);
  const toPx = (p: Point) => `${(p.x * box.width).toFixed(1)},${(p.y * box.height).toFixed(1)}`;

  const pointFrom = useCallback((event: PointerEvent | ReactPointerEvent): Point => {
    const rect = frameBox.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return { x: 0, y: 0 };
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  }, []);

  useEffect(() => {
    if (!grab) return;
    let current = grab;
    const clamp = (v: number) => Math.max(-0.2, Math.min(1.2, v));
    const onMove = (event: PointerEvent) => {
      const p = pointFrom(event);
      if (current.kind === "corner") {
        const index = current.index;
        onQuad(quadRef.current.map((corner, i) => (i === index ? { x: clamp(p.x), y: clamp(p.y) } : corner)) as Quad);
      } else {
        const rect = frameBox.current?.getBoundingClientRect();
        const travelled = Math.hypot((p.x - current.origin.x) * (rect?.width ?? 1), (p.y - current.origin.y) * (rect?.height ?? 1));
        if (!current.moved && travelled < 5) return;
        const dx = p.x - current.last.x;
        const dy = p.y - current.last.y;
        current = { ...current, last: p, moved: true };
        onQuad(quadRef.current.map((corner) => ({ x: clamp(corner.x + dx), y: clamp(corner.y + dy) })) as Quad);
      }
    };
    const onUp = () => {
      // A press that never travelled is a click on that hex.
      if (current.kind === "body" && !current.moved && current.hex) onSelect(current.hex);
      setGrab(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    // Bound once per grab; `quadRef` carries the live quad.
  }, [grab !== null, onQuad, onSelect, pointFrom]);

  const nudgeCorner = (index: number, dx: number, dy: number) => {
    onQuad(quad.map((corner, i) => (i === index ? { x: corner.x + dx, y: corner.y + dy } : corner)) as Quad);
  };

  const stepFrame = (direction: number) => {
    const element = video.current;
    if (!element) return;
    element.pause();
    element.currentTime = Math.max(0, Math.min(element.duration || 0, element.currentTime + direction / 30));
  };

  const cornerNames = ["top left", "top right", "bottom right", "bottom left"];

  return (
    <div className="capture">
      <div className="capture-tools">
        <button type="button" className="btn btn-quiet" onClick={() => onQuad(INGAME_QUAD)} title="Reset grid: back to the standard 16:9 in-game arena" aria-label="Reset grid">
          <RotateCcw size={14} aria-hidden="true" /> Reset
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => onQuad(flatQuad(capture.width / Math.max(1, capture.height)))} title="Flat grid: a straight-on grid for team-planner images" aria-label="Flat grid">
          <Grid2x2 size={14} aria-hidden="true" /> Flat
        </button>
        <button type="button" className="btn btn-quiet" onClick={onAutoFit} disabled={!hasBank || busy !== null} title="Nudge and scale the grid to where portraits match best">
          <Wand2 size={14} aria-hidden="true" /> Auto-fit
        </button>
        <span className="capture-gap" />
        <label className="field field-select">
          <span className="sr-only">Which boards to read</span>
          <select value={scope} onChange={(event) => onScope(event.target.value as DetectScope)}>
            <option value="both">Both boards</option>
            <option value="mine">My board only</option>
            <option value="theirs">Opponent only</option>
          </select>
        </label>
        <label className="sense" title="How eagerly a hex counts as a unit">
          <span>Sensitivity</span>
          <input type="range" min={0} max={1} step={0.05} value={sensitivity} onChange={(event) => onSensitivity(Number(event.target.value))} />
        </label>
        <button type="button" className="btn btn-brass" onClick={onDetect} disabled={!hasBank || busy !== null}>
          <ScanSearch size={15} aria-hidden="true" />
          {busy ? busy.label : "Detect units"}
        </button>
      </div>

      <div className="capture-stage">
        <div className="capture-fit" style={{ "--ratio": capture.width / Math.max(1, capture.height) } as React.CSSProperties}>
          <div ref={frameBox} className={`capture-frame${grab ? " is-grabbing" : ""}`}>
            {capture.kind === "image" ? (
              <img ref={image} src={capture.url} alt="Screenshot being read" draggable={false} />
            ) : (
              <video
                ref={video}
                src={capture.url}
                muted
                playsInline
                preload="auto"
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onTimeUpdate={(event) => setTime({ at: event.currentTarget.currentTime, duration: event.currentTarget.duration || 0 })}
                onLoadedMetadata={(event) => setTime({ at: 0, duration: event.currentTarget.duration || 0 })}
              />
            )}

            {box.width > 0 && (
              <svg className="capture-overlay" width={box.width} height={box.height} viewBox={`0 0 ${box.width} ${box.height}`}>
                <polygon
                  className="grid-body"
                  points={quad.map(toPx).join(" ")}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    const at = pointFrom(event);
                    setGrab({ kind: "body", last: at, origin: at, moved: false, hex: null });
                  }}
                />
                {footprints.map((foot, index) => {
                  const hex = ARENA_HEXES[index];
                  const selected = selection?.team === hex.team && selection.slot === hex.slot;
                  return (
                    <polygon
                      key={index}
                      className={`grid-hex team-${hex.team}${selected ? " selected" : ""}`}
                      points={foot.outline.map(toPx).join(" ")}
                      onPointerDown={(event) => {
                        event.preventDefault();
                        const at = pointFrom(event);
                        setGrab({ kind: "body", last: at, origin: at, moved: false, hex: { team: hex.team, slot: hex.slot } });
                      }}
                    />
                  );
                })}
                <polygon className="grid-edge" points={quad.map(toPx).join(" ")} />
                {quad.map((corner, index) => (
                  <g
                    key={index}
                    className="grid-corner"
                    transform={`translate(${corner.x * box.width} ${corner.y * box.height})`}
                    tabIndex={0}
                    role="slider"
                    aria-label={`Grid corner, ${cornerNames[index]}. Arrow keys nudge it.`}
                    aria-valuetext={`${Math.round(corner.x * 100)}% across, ${Math.round(corner.y * 100)}% down`}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setGrab({ kind: "corner", index });
                    }}
                    onKeyDown={(event) => {
                      const step = event.shiftKey ? 0.01 : 0.002;
                      const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
                      const move = moves[event.key];
                      if (move) {
                        event.preventDefault();
                        event.stopPropagation();
                        nudgeCorner(index, move[0], move[1]);
                      }
                    }}
                  >
                    <circle className="corner-hit" r={16} />
                    <circle className="corner-ring" r={8} />
                    <path className="corner-cross" d="M-13 0H-4M4 0H13M0 -13V-4M0 4V13" />
                  </g>
                ))}
              </svg>
            )}

            {box.width > 0 && (
              <div className="capture-units">
                {footprints.map((foot, index) => {
                  const hex = ARENA_HEXES[index];
                  const unit = unitAt(boards[hex.team], hex.slot);
                  if (!unit) return null;
                  const conf = confidence[confKey(hex.team, hex.slot)];
                  const level = conf === undefined ? "manual" : conf >= 0.75 ? "sure" : conf >= 0.5 ? "likely" : "unsure";
                  const selected = selection?.team === hex.team && selection.slot === hex.slot;
                  const name = data.champions.get(unit.champion_id)?.name ?? "Unit";
                  return (
                    <button
                      key={index}
                      type="button"
                      className={`capture-unit team-${hex.team} ${level}${selected ? " selected" : ""}`}
                      style={{ left: foot.centre.x * box.width, top: foot.centre.y * box.height }}
                      title={conf === undefined ? name : `${name}, ${Math.round(conf * 100)}% confidence. Click to correct.`}
                      onClick={() => onSelect({ team: hex.team, slot: hex.slot })}
                    >
                      <ChampIcon data={data} id={unit.champion_id} size={22} />
                      <span className="capture-unit-name">{name}</span>
                      {conf !== undefined && <span className="capture-unit-conf num">{Math.round(conf * 100)}</span>}
                    </button>
                  );
                })}
              </div>
            )}

            {busy && (
              <div className="capture-busy" role="status">
                <span className="capture-busy-bar" style={{ "--progress": busy.progress ?? 0 } as React.CSSProperties} data-indeterminate={busy.progress === null} />
                {busy.label}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="capture-foot">
        {capture.kind === "video" ? (
          <div className="video-controls">
            <button type="button" className="icon-btn" aria-label="Previous frame" title="Previous frame" onClick={() => stepFrame(-1)}>
              <StepBack size={15} />
            </button>
            <button
              type="button"
              className="play-btn"
              aria-label={playing ? "Pause clip" : "Play clip"}
              onClick={() => {
                const element = video.current;
                if (!element) return;
                if (element.paused) void element.play();
                else element.pause();
              }}
            >
              {playing ? <Pause size={16} /> : <Play size={16} />}
            </button>
            <button type="button" className="icon-btn" aria-label="Next frame" title="Next frame" onClick={() => stepFrame(1)}>
              <StepForward size={15} />
            </button>
            <div className="scrub">
              <input
                type="range"
                min={0}
                max={time.duration || 0}
                step={1 / 30}
                value={time.at}
                aria-label="Clip position"
                style={{ "--progress": time.duration > 0 ? time.at / time.duration : 0 } as React.CSSProperties}
                onChange={(event) => {
                  if (video.current) video.current.currentTime = Number(event.target.value);
                }}
              />
            </div>
            <span className="clock num">
              {time.at.toFixed(2)}
              <i>/</i>
              {time.duration.toFixed(1)} s
            </span>
            <span className="capture-hint">Pause on the first combat frame, then detect.</span>
          </div>
        ) : (
          <span className="capture-hint">Drag the corners onto the outer corners of the arena. Drag inside the grid to slide it.</span>
        )}
        <span className="capture-summary">
          {!hasBank ? "Portrait templates are not in this build, so detection is off. You can still click hexes to place units over the frame." : (summary ?? "No detection yet.")}
        </span>
      </div>
    </div>
  );
});
