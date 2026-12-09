import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Dispatch, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { NASHMAX } from "../brand";
import { costVar, monogram, type GameData } from "../data/schema";
import type { BoardPayload, BoardUnit, Suggestion } from "../engine/types";
import { ARENA_HEXES, COLS, ROWS, TEAM_ROWS, arenaToSlot, hexPoints, nearestHex, slotLabel, slotToArena, type ArenaHex, type Team } from "../lib/hex";
import { HEX_R, PLATE_H, PLATE_PAD, PLATE_W, plateLayout, plateSlotXY, plateXY } from "../lib/plate";
import { sharedIcons } from "../replay/iconCache";
import type { Playback } from "../replay/playback";
import { drawReplay } from "../replay/renderer";
import { confKey, spotlightOf, unitAt, type FightAction, type Selection } from "../state/store";

export interface PlateHandle {
  /** Start dragging a champion from the palette onto the board. */
  beginPaletteDrag(championId: number, event: ReactPointerEvent): void;
  focus(): void;
}

interface PlateProps {
  data: GameData;
  boards: [BoardPayload, BoardPayload];
  selection: Selection | null;
  confidence: Record<string, number>;
  mode: "board" | "replay";
  preview: Suggestion | null;
  playback: Playback;
  focusUid: number | null;
  dispatch: Dispatch<FightAction>;
  onActivateHex: (selection: Selection) => void;
  onTogglePlay: () => void;
}

type Drag =
  | { kind: "unit"; team: Team; slot: number; unit: BoardUnit; x: number; y: number; over: ArenaHex | null; moved: boolean; startX: number; startY: number }
  | { kind: "new"; team: Team | null; unit: BoardUnit; x: number; y: number; over: ArenaHex | null; moved: true; startX: number; startY: number };

const TOKEN_R = HEX_R * 0.6;
/** Star pips: five-point stars, or bright dots on the NashMax LED board. */
const STAR_GAP = NASHMAX ? 9.4 : 12.4;
const STAR_PATH = (() => {
  if (NASHMAX) return "M-3.6 0a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0-7.2 0Z";
  let d = "";
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    const radius = i % 2 === 0 ? 5.6 : 2.5;
    d += `${i === 0 ? "M" : "L"}${(Math.cos(angle) * radius).toFixed(2)} ${(Math.sin(angle) * radius).toFixed(2)}`;
  }
  return `${d}Z`;
})();

/* ------------------------------------------------------------------ token */

const UnitToken = memo(function UnitToken({
  data,
  unit,
  team,
  x,
  y,
  confidence,
  className = "",
}: {
  data: GameData;
  unit: BoardUnit;
  team: Team;
  x: number;
  y: number;
  confidence?: number;
  className?: string;
}) {
  const champ = data.champions.get(unit.champion_id);
  const icon = data.champIcon(unit.champion_id);
  const [broken, setBroken] = useState(false);
  const stars = Math.max(1, Math.min(3, unit.star));
  const level = confidence === undefined ? null : confidence >= 0.75 ? "sure" : confidence >= 0.5 ? "likely" : "unsure";
  return (
    <g
      className={`token team-${team} star-${stars} ${className}`}
      style={{ transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`, "--cost": champ ? costVar(champ.cost) : "var(--ink-3)" } as React.CSSProperties}
    >
      <g className="token-body">
      <ellipse className="token-shadow" cx={0} cy={TOKEN_R * 0.92} rx={TOKEN_R * 0.9} ry={TOKEN_R * 0.3} />
      <circle className="token-disc" r={TOKEN_R} />
      {icon && !broken ? (
        <image href={icon} x={-TOKEN_R} y={-TOKEN_R} width={TOKEN_R * 2} height={TOKEN_R * 2} clipPath="url(#token-clip)" preserveAspectRatio="xMidYMid slice" onError={() => setBroken(true)} />
      ) : (
        <>
          <circle className="token-cost-wash" r={TOKEN_R} mask={NASHMAX ? "url(#led-mask)" : undefined} />
          <text className="token-mono" y={1} textAnchor="middle" dominantBaseline="middle">
            {monogram(champ?.name ?? "?")}
          </text>
        </>
      )}
      <circle className="token-ring" r={TOKEN_R} />
      {stars >= 3 && <circle className="token-keyline" r={TOKEN_R + 3.6} />}
      {level && level !== "sure" && <circle className={`token-doubt ${level}`} r={TOKEN_R + 7} />}
      <g className="token-stars" transform={`translate(${(-(stars - 1) * STAR_GAP) / 2} ${-TOKEN_R - 3})`}>
        {Array.from({ length: stars }, (_, i) => (
          <path key={i} d={STAR_PATH} transform={`translate(${i * STAR_GAP} 0)`} />
        ))}
      </g>
      {unit.items.length > 0 && (
        <g transform={`translate(${-(unit.items.length * 15 + (unit.items.length - 1) * 2) / 2} ${TOKEN_R - 9})`}>
          {unit.items.slice(0, 3).map((itemId, i) => (
            <ItemChip key={`${itemId}-${i}`} data={data} itemId={itemId} x={i * 17} />
          ))}
        </g>
      )}
      {level && (
        <g className={`token-confidence ${level}`} transform={`translate(${TOKEN_R * 0.78} ${-TOKEN_R * 0.62})`}>
          <rect x={-15} y={-8} width={30} height={16} rx={8} />
          <text textAnchor="middle" dominantBaseline="middle" y={0.5}>
            {Math.round((confidence ?? 0) * 100)}
          </text>
        </g>
      )}
      </g>
    </g>
  );
});

function ItemChip({ data, itemId, x }: { data: GameData; itemId: number; x: number }) {
  const icon = data.itemIcon(itemId);
  const [broken, setBroken] = useState(false);
  const name = data.items.get(itemId)?.name ?? "";
  return (
    <g className="token-item" transform={`translate(${x} 0)`}>
      <rect width={15} height={15} rx={2.5} />
      {icon && !broken ? (
        <image href={icon} width={15} height={15} clipPath="url(#item-clip)" preserveAspectRatio="xMidYMid slice" onError={() => setBroken(true)} />
      ) : (
        <text x={7.5} y={8.2} textAnchor="middle" dominantBaseline="middle">
          {name.slice(0, 1)}
        </text>
      )}
    </g>
  );
}

/* ------------------------------------------------------------------ arrows */

function arrowPath(from: [number, number], to: [number, number], bow = 0.2): string {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy) || 1;
  const trim = Math.min(TOKEN_R + 5, length * 0.3);
  const ux = dx / length;
  const uy = dy / length;
  const cx = (from[0] + to[0]) / 2 + uy * length * bow;
  const cy = (from[1] + to[1]) / 2 - ux * length * bow;
  const start = [from[0] + ux * trim * 0.6 + (cx - from[0]) * 0.08, from[1] + uy * trim * 0.6 + (cy - from[1]) * 0.08];
  // Pull the tip back along the curve's end tangent so the head rests on the token's edge.
  const tx = to[0] - cx;
  const ty = to[1] - cy;
  const tl = Math.hypot(tx, ty) || 1;
  const end = [to[0] - (tx / tl) * trim, to[1] - (ty / tl) * trim];
  return `M${start[0].toFixed(1)} ${start[1].toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${end[0].toFixed(1)} ${end[1].toFixed(1)}`;
}

function PreviewLayer({ data, board, preview }: { data: GameData; board: BoardPayload; preview: Suggestion }) {
  const after = preview.board_a;
  return (
    <g className="preview-layer" key={preview.id}>
      {preview.moves.map((move, index) => {
        const delay = `${Math.min(index, 8) * 45}ms`;
        if (move.kind === "move" && move.from_slot != null && move.to_slot != null) {
          const from = plateSlotXY(0, move.from_slot);
          const to = plateSlotXY(0, move.to_slot);
          const ghost = unitAt(after, move.to_slot) ?? unitAt(board, move.from_slot);
          return (
            <g key={index} style={{ "--delay": delay } as React.CSSProperties}>
              {ghost && <UnitToken data={data} unit={ghost} team={0} x={to[0]} y={to[1]} className="ghost" />}
              <circle className="preview-landing" cx={to[0]} cy={to[1]} r={TOKEN_R + 6} />
              <path className="preview-arrow-halo" d={arrowPath(from, to)} pathLength={1} />
              <path className="preview-arrow" d={arrowPath(from, to)} pathLength={1} markerEnd="url(#arrow-head)" />
            </g>
          );
        }
        if (move.kind === "item" && move.to_slot != null) {
          const to = plateSlotXY(0, move.to_slot);
          const from = move.from_slot != null ? plateSlotXY(0, move.from_slot) : null;
          const icon = move.item_id != null ? data.itemIcon(move.item_id) : null;
          return (
            <g key={index} style={{ "--delay": delay } as React.CSSProperties}>
              {from && <path className="preview-arrow item" d={arrowPath(from, to, 0.16)} pathLength={1} markerEnd="url(#arrow-head)" />}
              <circle className="preview-landing" cx={to[0]} cy={to[1]} r={TOKEN_R + 6} />
              <g className="preview-item" transform={`translate(${to[0] + TOKEN_R * 0.55} ${to[1] - TOKEN_R - 4})`}>
                <rect x={-11} y={-11} width={22} height={22} rx={4} />
                {icon ? (
                  <image href={icon} x={-9.5} y={-9.5} width={19} height={19} />
                ) : (
                  <text textAnchor="middle" dominantBaseline="middle" y={1}>
                    +
                  </text>
                )}
              </g>
            </g>
          );
        }
        if (move.kind === "star") {
          const slot = move.to_slot ?? move.from_slot;
          if (slot == null) return null;
          const at = plateSlotXY(0, slot);
          const star = unitAt(after, slot)?.star ?? 3;
          return (
            <g key={index} style={{ "--delay": delay } as React.CSSProperties}>
              <circle className="preview-landing pulse" cx={at[0]} cy={at[1]} r={TOKEN_R + 6} />
              <g className="preview-tag" transform={`translate(${at[0]} ${at[1] - TOKEN_R - 17})`}>
                <rect x={-21} y={-10} width={42} height={20} rx={10} />
                <text textAnchor="middle" dominantBaseline="middle" y={1}>
                  {star}★
                </text>
              </g>
            </g>
          );
        }
        return null;
      })}
    </g>
  );
}

/* ------------------------------------------------------------------ plate */

export const Plate = forwardRef<PlateHandle, PlateProps>(function Plate(
  { data, boards, selection, confidence, mode, preview, playback, focusUid, dispatch, onActivateHex, onTogglePlay },
  ref,
) {
  const root = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const byPointer = useRef(false);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const showBoard = mode === "board" || preview !== null;

  const toPlate = useCallback((clientX: number, clientY: number): [number, number] => {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return [0, 0];
    return [((clientX - rect.left) / rect.width) * PLATE_W, ((clientY - rect.top) / rect.height) * PLATE_H];
  }, []);

  const hexAt = useCallback((x: number, y: number): ArenaHex | null => nearestHex((x - PLATE_PAD.left) / HEX_R, (y - PLATE_PAD.top) / HEX_R, 1), []);

  /* ---------------- drag and drop (pointer based, works for mouse, pen and touch) */

  const finishDrag = useCallback(
    (current: Drag, cancelled: boolean) => {
      setDrag(null);
      if (cancelled) return;
      if (current.kind === "unit") {
        if (!current.moved) {
          onActivateHex({ team: current.team, slot: current.slot });
          return;
        }
        if (current.over && current.over.team === current.team) {
          dispatch({ type: "move", team: current.team, from: current.slot, to: current.over.slot });
        } else if (!current.over) {
          dispatch({ type: "remove", team: current.team, slot: current.slot });
        }
        return;
      }
      if (current.over) {
        dispatch({ type: "place", team: current.over.team, slot: current.over.slot, championId: current.unit.champion_id });
      }
    },
    [dispatch, onActivateHex],
  );

  useEffect(() => {
    if (!drag) return;
    const onMove = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;
      const [x, y] = toPlate(event.clientX, event.clientY);
      const moved = current.moved || Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > 5;
      setDrag({ ...current, x, y, over: moved ? hexAt(x, y) : null, moved } as Drag);
    };
    const onUp = () => {
      const current = dragRef.current;
      if (current) finishDrag(current, false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && dragRef.current) finishDrag(dragRef.current, true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
    };
    // Listeners are bound once per drag; `dragRef` carries the live state.
  }, [drag !== null, finishDrag, hexAt, toPlate]);

  useImperativeHandle(
    ref,
    () => ({
      beginPaletteDrag(championId, event) {
        const [x, y] = toPlate(event.clientX, event.clientY);
        setDrag({ kind: "new", team: null, unit: { champion_id: championId, slot: -1, star: 2, items: [] }, x, y, over: null, moved: true, startX: event.clientX, startY: event.clientY });
      },
      focus() {
        root.current?.focus();
      },
    }),
    [toPlate],
  );

  const onUnitPointerDown = (event: ReactPointerEvent, team: Team, unit: BoardUnit) => {
    if (event.button !== 0 || !showBoard) return;
    event.preventDefault();
    root.current?.focus({ preventScroll: true });
    const [x, y] = toPlate(event.clientX, event.clientY);
    setDrag({ kind: "unit", team, slot: unit.slot, unit, x, y, over: null, moved: false, startX: event.clientX, startY: event.clientY });
  };

  /* ---------------- keyboard: arrows walk the hexes, Shift+arrows carry the unit */

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (!showBoard || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key.startsWith("Arrow")) setKeyboardFocus(true);
    const arrows: Record<string, [number, number]> = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [1, 0], ArrowDown: [-1, 0] };
    if (event.key in arrows) {
      event.preventDefault();
      const current = selection ?? { team: 0 as Team, slot: boards[0].units[0]?.slot ?? 3 };
      if (!selection) {
        onActivateHex(current);
        return;
      }
      const [row, col] = slotToArena(current.team, current.slot);
      const [dr, dc] = arrows[event.key];
      const nextRow = Math.max(0, Math.min(ROWS - 1, row + dr));
      const nextCol = Math.max(0, Math.min(COLS - 1, col + dc));
      const next = arenaToSlot(nextRow, nextCol);
      if (event.shiftKey) {
        if (next.team === current.team && unitAt(boards[current.team], current.slot)) dispatch({ type: "move", team: current.team, from: current.slot, to: next.slot });
      } else {
        onActivateHex(next);
      }
      return;
    }
    if (!selection) return;
    const unit = unitAt(boards[selection.team], selection.slot);
    if ((event.key === "Delete" || event.key === "Backspace") && unit) {
      event.preventDefault();
      dispatch({ type: "remove", team: selection.team, slot: selection.slot });
    } else if (unit && (event.key === "1" || event.key === "2" || event.key === "3")) {
      dispatch({ type: "star", team: selection.team, slot: selection.slot, star: Number(event.key) as 1 | 2 | 3 });
    } else if (event.key === "Escape") {
      dispatch({ type: "select", selection: null });
    }
  };

  /* ---------------- replay canvas */

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const ctx = element.getContext("2d");
    if (!ctx) return;
    let width = 0;
    let dpr = 1;
    const paint = (tick: number) => {
      if (!playback.model || width === 0) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, (width * PLATE_H) / PLATE_W + 2);
      drawReplay(ctx, plateLayout(width), playback.model, tick, { grid: false, icons: sharedIcons, champIcon: data.champIcon, focus: focusUid });
    };
    const resize = () => {
      const rect = element.getBoundingClientRect();
      dpr = Math.min(2.5, window.devicePixelRatio || 1);
      width = rect.width;
      element.width = Math.max(1, Math.round(rect.width * dpr));
      element.height = Math.max(1, Math.round(rect.height * dpr));
      paint(playback.tick);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    const offFrame = playback.onFrame(paint);
    const offIcons = sharedIcons.subscribe(() => paint(playback.tick));
    return () => {
      observer.disconnect();
      offFrame();
      offIcons();
    };
  }, [playback, data, focusUid]);

  /* ---------------- derived drawing data */

  const occupied = useMemo(() => {
    const map = new Map<string, BoardUnit>();
    boards.forEach((board, team) => board.units.forEach((u) => map.set(`${team}:${u.slot}`, u)));
    return map;
  }, [boards]);

  const previewOrigins = useMemo(() => {
    const set = new Set<number>();
    if (preview) for (const move of preview.moves) if (move.kind === "move" && move.from_slot != null) set.add(move.from_slot);
    return set;
  }, [preview]);

  const dragTeam = drag ? (drag.kind === "unit" ? drag.team : (drag.over?.team ?? null)) : null;
  const dropHex = drag?.moved ? drag.over : null;
  const removing = drag?.kind === "unit" && drag.moved && !drag.over;
  const selectedUnit = selection ? unitAt(boards[selection.team], selection.slot) : undefined;
  const selectedName = selectedUnit ? data.champions.get(selectedUnit.champion_id)?.name : null;

  return (
    <div
      ref={root}
      className={`plate ${showBoard ? "is-board" : "is-replay"}${drag?.moved ? " is-dragging" : ""}${keyboardFocus ? " is-keyboard" : ""}`}
      tabIndex={0}
      onPointerDownCapture={() => {
        byPointer.current = true;
        setKeyboardFocus(false);
      }}
      onFocus={() => {
        if (!byPointer.current) setKeyboardFocus(true);
        byPointer.current = false;
      }}
      onBlur={() => setKeyboardFocus(false)}
      role="group"
      aria-label="Hex board. Arrow keys move the selection, Shift plus arrows move the unit, Delete removes it."
      onKeyDown={onKeyDown}
    >
      <svg ref={svg} className="plate-svg" viewBox={`0 0 ${PLATE_W.toFixed(1)} ${PLATE_H.toFixed(1)}`} aria-hidden="true">
        <defs>
          <clipPath id="token-clip" clipPathUnits="objectBoundingBox">
            <circle cx={0.5} cy={0.5} r={0.5} />
          </clipPath>
          <clipPath id="item-clip" clipPathUnits="objectBoundingBox">
            <rect width={1} height={1} rx={0.16} />
          </clipPath>
          {NASHMAX && (
            <>
              {/* LED dots: a token's cost wash shows only through a grid of round holes. */}
              <pattern id="led-dots" width={5} height={5} x={-2.5} y={-2.5} patternUnits="userSpaceOnUse">
                <circle cx={2.5} cy={2.5} r={1.55} fill="#fff" />
              </pattern>
              <mask id="led-mask" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x={-TOKEN_R} y={-TOKEN_R} width={TOKEN_R * 2} height={TOKEN_R * 2}>
                <circle r={TOKEN_R - 1.5} fill="url(#led-dots)" />
              </mask>
            </>
          )}
          <marker id="arrow-head" viewBox="0 0 10 10" refX={7.5} refY={5} markerWidth={4.2} markerHeight={4.2} orient="auto-start-reverse">
            <path d="M0.5 1 L9 5 L0.5 9 L3 5 Z" className="arrow-head" />
          </marker>
        </defs>

        <PlateFurniture />

        <g className="hexes">
          {ARENA_HEXES.map((hex) => {
            const [x, y] = plateXY(hex.row, hex.col);
            const key = `${hex.team}:${hex.slot}`;
            const isSelected = selection?.team === hex.team && selection.slot === hex.slot;
            const isDrop = dropHex === hex && (drag?.kind === "new" || hex.team === dragTeam);
            const barred = drag?.moved && drag.kind === "unit" && hex.team !== drag.team;
            return (
              <polygon
                key={key}
                className={`hex team-${hex.team}${isSelected ? " selected" : ""}${isDrop ? " drop" : ""}${barred ? " barred" : ""}${occupied.has(key) ? " filled" : ""}`}
                points={hexPoints(x, y, HEX_R * 0.93)}
                onClick={() => {
                  if (!showBoard) onTogglePlay();
                  else if (!occupied.has(key)) onActivateHex({ team: hex.team, slot: hex.slot });
                }}
              />
            );
          })}
        </g>

        <g className="markers">
          {boards.map((board, teamIndex) => {
            const team = teamIndex as Team;
            const spot = spotlightOf(board);
            return (
              <g key={team}>
                {(board.trait_summon_slots ?? []).map((summon) => {
                  const [x, y] = plateSlotXY(team, summon.slot);
                  return (
                    <g key={`s${summon.slot}`} className={`summon-mark team-${team}`}>
                      <polygon points={hexPoints(x, y, HEX_R * 0.74)} />
                      <text x={x} y={y + 1} textAnchor="middle" dominantBaseline="middle">
                        {summon.name.length > 9 ? `${summon.name.slice(0, 8)}…` : summon.name}
                      </text>
                    </g>
                  );
                })}
                {spot !== null && unitAt(board, spot) && (
                  <g className={`spot-mark team-${team}`}>
                    <polygon points={hexPoints(...plateSlotXY(team, spot), HEX_R * 0.84)} />
                  </g>
                )}
              </g>
            );
          })}
        </g>

        <g className="units">
          {boards.map((board, teamIndex) => {
            const team = teamIndex as Team;
            // Key by champion and ordinal, not by hex, so a moved unit glides to its new hex.
            const ordinals = new Map<number, number>();
            return board.units.map((unit) => {
              const ordinal = ordinals.get(unit.champion_id) ?? 0;
              ordinals.set(unit.champion_id, ordinal + 1);
              const [x, y] = plateSlotXY(team, unit.slot);
              const isDragged = drag?.kind === "unit" && drag.moved && drag.team === team && drag.slot === unit.slot;
              const leaving = team === 0 && previewOrigins.has(unit.slot);
              return (
                <g
                  key={`${team}:${unit.champion_id}:${ordinal}`}
                  className={`unit${isDragged ? " dragged" : ""}${leaving ? " leaving" : ""}`}
                  onPointerDown={(event) => onUnitPointerDown(event, team, unit)}
                >
                  <UnitToken data={data} unit={unit} team={team} x={x} y={y} confidence={confidence[confKey(team, unit.slot)]} />
                </g>
              );
            });
          })}
        </g>

        {preview && showBoard && <PreviewLayer data={data} board={boards[0]} preview={preview} />}

        {drag?.moved && (
          <g className={`drag-ghost${removing ? " removing" : ""}`}>
            <UnitToken data={data} unit={drag.unit} team={drag.kind === "unit" ? drag.team : (drag.over?.team ?? 0)} x={drag.x} y={drag.y} />
            {removing && (
              <g transform={`translate(${drag.x} ${drag.y + TOKEN_R + 20})`} className="drag-hint">
                <rect x={-58} y={-11} width={116} height={22} rx={11} />
                <text textAnchor="middle" dominantBaseline="middle" y={1}>
                  Release to remove
                </text>
              </g>
            )}
          </g>
        )}
      </svg>

      <canvas ref={canvas} className="plate-canvas" aria-hidden="true" />

      <p className="sr-only" aria-live="polite">
        {selection
          ? `${selectedName ? `${selectedName}, ${selectedUnit?.star} star,` : "Empty hex"} ${slotLabel(selection.slot)}, ${selection.team === 0 ? "your board" : "opponent"}`
          : ""}
      </p>
    </div>
  );
});

/** Drafting marks: registration crosses, row letters and column numbers for both halves. */
const PlateFurniture = memo(function PlateFurniture() {
  const marks: Array<[number, number]> = [
    [10, 10],
    [PLATE_W - 10, 10],
    [10, PLATE_H - 10],
    [PLATE_W - 10, PLATE_H - 10],
  ];
  const rows = [];
  for (let row = 0; row < ROWS; row++) {
    const [, y] = plateXY(row, 0);
    const local = row < TEAM_ROWS ? TEAM_ROWS - 1 - row : row - TEAM_ROWS;
    rows.push(
      <text key={row} className={`plate-coord team-${row < TEAM_ROWS ? 0 : 1}`} x={PLATE_PAD.left - 22} y={y + 1} textAnchor="middle" dominantBaseline="middle">
        {"ABCD"[local]}
      </text>,
    );
  }
  const cols = [];
  for (let col = 0; col < COLS; col++) {
    const [bottomX, bottomY] = plateXY(0, col);
    const [topX, topY] = plateXY(ROWS - 1, col);
    cols.push(
      <text key={`a${col}`} className="plate-coord team-0" x={bottomX} y={bottomY + HEX_R + 13} textAnchor="middle" dominantBaseline="middle">
        {col + 1}
      </text>,
      <text key={`b${col}`} className="plate-coord team-1" x={topX} y={topY - HEX_R - 12} textAnchor="middle" dominantBaseline="middle">
        {COLS - col}
      </text>,
    );
  }
  return (
    <g className="plate-furniture">
      {marks.map(([x, y], i) => (
        <path key={i} className="plate-register" d={`M${x - 6} ${y}H${x + 6}M${x} ${y - 6}V${y + 6}`} />
      ))}
      {rows}
      {cols}
    </g>
  );
});
