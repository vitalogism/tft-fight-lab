import { ArrowUpDown, Check, CircleAlert, Download, Eraser, ExternalLink, FlipHorizontal2, Pause, Play, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type Dispatch } from "react";
import type { GameData } from "../data/schema";
import type { BoardPayload, ProPreset, SimulateFightResult } from "../engine/types";
import type { Team } from "../lib/hex";
import { tallyTraits } from "../lib/traits";
import { SPEEDS, usePlayback, type Playback } from "../replay/playback";
import { meterAt, type TraceModel } from "../replay/traceModel";
import type { FightAction } from "../state/store";
import { DotNum } from "./Brand";
import { ChampIcon, Kbd, Popover, Segmented, pct } from "./primitives";

/* ------------------------------------------------------------------ win strip */

export type SimState =
  | { status: "idle" }
  | { status: "running"; previous: SimulateFightResult | null }
  | { status: "error"; message: string; previous: SimulateFightResult | null }
  | { status: "done"; result: SimulateFightResult };

export function currentResult(sim: SimState): SimulateFightResult | null {
  if (sim.status === "done") return sim.result;
  if (sim.status === "running" || sim.status === "error") return sim.previous;
  return null;
}

/** Tween a number toward its target so the bar and the percentages move together. */
function useTween(target: number, duration = 420): number {
  const [value, setValue] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setValue(target);
      from.current = target;
      return;
    }
    const start = performance.now();
    const origin = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - p) ** 4;
      const next = origin + (target - origin) * eased;
      from.current = next;
      setValue(next);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return value;
}

export function WinStrip({
  sim,
  names,
  preset,
  pristine,
  swapped,
  ready,
  before,
}: {
  sim: SimState;
  names: [string, string];
  preset: ProPreset | null;
  pristine: boolean;
  swapped: boolean;
  ready: boolean;
  /** Win rate before the last applied counterfactual, for the swing marker. */
  before: number | null;
}) {
  const result = currentResult(sim);
  const rate = result ? result.win_rate_a : 0.5;
  const shown = useTween(rate);
  const busy = sim.status === "running";
  const empty = !result;

  let verdict: { tone: "gain" | "brass" | "plain"; text: string; icon: "check" | "alert" | null } | null = null;
  if (result && preset) {
    const effectiveRealWinner = swapped ? (preset.real_winner === "A" ? "B" : "A") : preset.real_winner;
    const realName = effectiveRealWinner === "A" ? names[0] : names[1];
    if (!pristine) {
      verdict = { tone: "plain", text: `Edited · the VOD went to ${realName}`, icon: null };
    } else {
      const simWinner = result.win_rate_a >= 0.5 ? "A" : "B";
      verdict =
        simWinner === effectiveRealWinner
          ? { tone: "gain", text: `Matches the VOD · ${realName} won`, icon: "check" }
          : { tone: "brass", text: `Upset · the VOD went to ${realName}`, icon: "alert" };
    }
  }

  return (
    <section className={`winstrip${busy ? " is-busy" : ""}${empty ? " is-empty" : ""}`} aria-label="Win probability">
      <div className="win-side team-0">
        <span className="win-name">{names[0]}</span>
        <span className="win-pct num">{empty ? "—" : <DotNum text={pct(shown)} />}</span>
      </div>
      <div className="win-mid">
        {verdict ? (
          <p className={`verdict tone-${verdict.tone}`}>
            {verdict.icon === "check" && <Check size={13} aria-hidden="true" />}
            {verdict.icon === "alert" && <CircleAlert size={13} aria-hidden="true" />}
            <span>{verdict.text}</span>
            {preset?.vod_url && (
              <a className="verdict-vod" href={preset.vod_url} target="_blank" rel="noreferrer noopener" title="Open the Twitch VOD at this fight">
                VOD <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
          </p>
        ) : (
          <p className="verdict tone-plain">
            {sim.status === "error"
              ? "The simulation stopped. Check the board."
              : !ready
                ? "Starting the combat engine…"
                : empty
                  ? "Put units on both boards to simulate"
                  : result.win_rate_a > 0.6
                    ? `${names[0]} is favoured`
                    : result.win_rate_a < 0.4
                      ? `${names[1]} is favoured`
                      : "Close fight"}
          </p>
        )}
        <p className="win-stats num">
          {result ? (
            <>
              <span>{result.trials} trials</span>
              <span>
                survivors {result.mean_surv_a.toFixed(1)} v {result.mean_surv_b.toFixed(1)}
              </span>
              <span>mean {result.mean_duration_sec.toFixed(1)} s</span>
              {result.ties > 0 && <span>{result.ties} draws</span>}
              {before !== null && Math.abs(before - result.win_rate_a) > 0.005 && <span className="was">was {pct(before)} before the play</span>}
            </>
          ) : (
            <span>{ready ? "96 symmetric trials per run" : "Loading Set 19 data"}</span>
          )}
        </p>
      </div>
      <div className="win-side team-1">
        <span className="win-pct num">{empty ? "—" : <DotNum text={pct(1 - shown)} />}</span>
        <span className="win-name">{names[1]}</span>
      </div>
      <div
        className="win-bar"
        role="meter"
        aria-label={`${names[0]} win probability`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(rate * 100)}
        style={{ "--share": empty ? 0.5 : shown } as React.CSSProperties}
      >
        <span className="win-fill" />
        <span className="win-half" />
        {before !== null && result && Math.abs(before - result.win_rate_a) > 0.005 && (
          <span className="win-before" style={{ left: `${before * 100}%` }} title={`Before the applied play: ${pct(before)}`} />
        )}
        <span className="win-progress" aria-hidden="true" />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ team bar */

const TIER_NAME = ["", "Silver", "Gold", "Prismatic"];

export function TeamBar({
  data,
  team,
  name,
  board,
  dispatch,
  onSwap,
  disabled,
}: {
  data: GameData;
  team: Team;
  name: string;
  board: BoardPayload;
  dispatch: Dispatch<FightAction>;
  onSwap?: () => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const anchors = useRef<Array<HTMLButtonElement | null>>([]);
  const slots = [0, 1, 2];
  const setAugment = (index: number, id: number | null) => {
    const next = [...board.augments];
    if (id === null) next.splice(index, 1);
    else if (index < next.length) next[index] = id;
    else next.push(id);
    dispatch({ type: "augments", team, augments: next });
  };

  return (
    <div className={`teambar team-${team}`}>
      <span className="teambar-name">
        <span className="team-dot" aria-hidden="true" />
        {name}
      </span>
      <span className="teambar-count num">
        {board.units.length} unit{board.units.length === 1 ? "" : "s"}
      </span>
      <label className="teambar-level">
        <span className="level-label">Lvl</span>
        <select
          value={board.level ?? ""}
          disabled={disabled}
          aria-label={`${name} level`}
          onChange={(event) => dispatch({ type: "level", team, level: event.target.value === "" ? undefined : Number(event.target.value) })}
        >
          <option value="">auto</option>
          {[3, 4, 5, 6, 7, 8, 9, 10].map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </label>
      <div className="teambar-augments" role="group" aria-label={`${name} augments`}>
        {slots.map((index) => {
          const id = board.augments[index];
          const augment = id !== undefined ? data.augments.get(id) : undefined;
          const reachable = index <= board.augments.length;
          return (
            <button
              key={index}
              ref={(element) => {
                anchors.current[index] = element;
              }}
              type="button"
              className={`augment-slot${augment ? ` tier-${augment.tier}` : " empty"}`}
              disabled={disabled || !reachable}
              aria-expanded={open === index}
              title={augment ? `${augment.name} (${TIER_NAME[augment.tier] ?? "Augment"})` : "Add an augment"}
              onClick={() => setOpen(open === index ? null : index)}
            >
              {augment ? <span className="augment-name">{augment.name}</span> : <Plus size={12} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <div className="teambar-actions">
        <button type="button" className="icon-btn" title={team === 0 ? "Mirror your board left to right (M)" : "Mirror the opponent's board"} aria-label={`Mirror ${name}`} disabled={disabled} onClick={() => dispatch({ type: "mirror", team })}>
          <FlipHorizontal2 size={15} />
        </button>
        <button type="button" className="icon-btn" title={`Clear ${name}`} aria-label={`Clear ${name}`} disabled={disabled || board.units.length === 0} onClick={() => dispatch({ type: "clear", team })}>
          <Eraser size={15} />
        </button>
        {team === 1 && (
          <button
            type="button"
            className="btn btn-quiet teambar-swap"
            title="Swap top and bottom boards so you can optimize this opponent's side (S)"
            aria-label="Swap boards"
            disabled={disabled}
            onClick={() => (onSwap ? onSwap() : dispatch({ type: "swapSides" }))}
          >
            <ArrowUpDown size={13} aria-hidden="true" />
            <span>Swap</span>
          </button>
        )}
      </div>
      {open !== null && (
        <Popover anchor={anchors.current[open]} onClose={() => setOpen(null)} label="Choose an augment" width={320}>
          <AugmentPicker
            data={data}
            current={board.augments[open]}
            taken={board.augments}
            onPick={(id) => {
              setAugment(open, id);
              setOpen(null);
            }}
          />
        </Popover>
      )}
    </div>
  );
}

function AugmentPicker({ data, current, taken, onPick }: { data: GameData; current: number | undefined; taken: number[]; onPick: (id: number | null) => void }) {
  const [query, setQuery] = useState("");
  const [tier, setTier] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.schema.augments
      .filter((a) => (tier === 0 || a.tier === tier) && (!q || a.name.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name) || a.tier - b.tier)
      .slice(0, 80);
  }, [data, query, tier]);
  return (
    <div className="picker">
      <label className="field field-search">
        <Search size={14} aria-hidden="true" />
        <span className="sr-only">Search augments</span>
        <input ref={input} type="search" value={query} placeholder="Search augments" onChange={(event) => setQuery(event.target.value)} />
      </label>
      <Segmented
        label="Augment tier"
        className="tier-seg"
        value={tier}
        onChange={setTier}
        options={[
          { value: 0, label: "All" },
          { value: 1, label: "Silver" },
          { value: 2, label: "Gold" },
          { value: 3, label: "Prismatic" },
        ]}
      />
      <div className="picker-scroll">
        {current !== undefined && (
          <button type="button" className="augment-row remove" onClick={() => onPick(null)}>
            <X size={13} aria-hidden="true" /> Remove {data.augments.get(current)?.name ?? "augment"}
          </button>
        )}
        {list.length === 0 && <p className="palette-empty">No augment matches “{query}”.</p>}
        {list.map((augment) => (
          <button key={augment.id} type="button" className={`augment-row tier-${augment.tier}`} disabled={taken.includes(augment.id) && augment.id !== current} onClick={() => onPick(augment.id)}>
            <span className="augment-gem" aria-hidden="true" />
            <span className="augment-row-name">{augment.name}</span>
            <span className="augment-row-tier">{TIER_NAME[augment.tier] ?? ""}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ traits */

/** At most four breakpoints, centred on the active one, so long ladders stay readable. */
function windowed(breakpoints: number[], tier: number): number[] {
  if (breakpoints.length <= 4) return breakpoints;
  const start = Math.max(0, Math.min(breakpoints.length - 4, tier - 1));
  return breakpoints.slice(start, start + 4);
}

export function TraitList({ data, board, team, title }: { data: GameData; board: BoardPayload; team: Team; title: string }) {
  const traits = useMemo(() => tallyTraits(board, data).filter((t) => !t.unique), [board, data]);
  const active = traits.filter((t) => t.active).length;
  return (
    <section className={`traits team-${team}`} aria-label={title}>
      <h2 className="rail-label">
        {title}
        <span className="rail-count num">{active} active</span>
      </h2>
      {traits.length === 0 ? (
        <p className="traits-empty">Traits appear as units are placed.</p>
      ) : (
        <ul className="trait-list">
          {traits.map((trait) => {
            const next = trait.breakpoints.find((bp) => bp > trait.count);
            return (
              <li key={trait.id} className={`trait${trait.active ? " active" : ""} tier-${Math.min(3, trait.tier + 1)}`} title={`${trait.name}: ${trait.count} of ${trait.breakpoints.join(" / ")}`}>
                <span className="trait-count num">{trait.count}</span>
                <span className="trait-name">{trait.name}</span>
                {trait.active ? (
                  <span className="trait-steps num" aria-label={`breakpoints ${trait.breakpoints.join(", ")}`}>
                    {windowed(trait.breakpoints, trait.tier).map((bp, i) => (
                      <span key={bp} className={trait.count >= bp ? "hit" : bp === next ? "next" : ""}>
                        {i > 0 && <i>/</i>}
                        {bp}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="trait-steps num" aria-label={`${trait.count} of ${next ?? trait.breakpoints[0]}`}>
                    <i>/</i>
                    {next ?? trait.breakpoints[0]}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ damage meter */

export function DamagePanel({
  data,
  sim,
  model,
  playback,
  mode,
  names,
  onFocus,
}: {
  data: GameData;
  sim: SimulateFightResult | null;
  model: TraceModel | null;
  playback: Playback;
  mode: "board" | "replay";
  names: [string, string];
  onFocus: (uid: number | null) => void;
}) {
  const snapshot = usePlayback(playback);
  const [view, setView] = useState<"replay" | "mean">("replay");
  const live = view === "replay" && model !== null;

  const rows = useMemo(() => {
    if (live && model) {
      const tick = mode === "replay" ? snapshot.tick : model.total;
      return meterAt(model, tick).map((row) => ({
        key: `u${row.uid}`,
        uid: row.uid as number | null,
        team: (row.unit.team === 1 ? 1 : 0) as Team,
        championId: row.unit.champion_id,
        name: row.unit.summon_name || row.unit.name,
        star: row.unit.star,
        damage: row.damage,
        detail: `${row.casts} cast${row.casts === 1 ? "" : "s"} · ${row.kills} kill${row.kills === 1 ? "" : "s"}`,
        dead: row.dead,
      }));
    }
    return (sim?.unit_stats ?? [])
      .map((stat) => ({
        key: `s${stat.team}:${stat.slot}`,
        uid: null as number | null,
        team: stat.team as Team,
        championId: stat.champion_id,
        name: data.champions.get(stat.champion_id)?.name ?? `Champion ${stat.champion_id}`,
        star: stat.star,
        damage: stat.mean_damage,
        detail: `${stat.mean_casts.toFixed(1)} casts · survives ${Math.round(stat.survival_rate * 100)}%`,
        dead: false,
      }))
      .sort((a, b) => b.damage - a.damage);
  }, [live, model, mode, snapshot.tick, sim, data]);

  const max = Math.max(1, ...rows.map((r) => r.damage));
  const totals: [number, number] = [0, 0];
  rows.forEach((row) => (totals[row.team] += row.damage));
  const seconds = live && model ? Math.max(0.5, (mode === "replay" ? snapshot.tick : model.total) * model.dt) : null;

  return (
    <section className="damage" aria-label="Damage meter">
      <header className="damage-head">
        <h2 className="serif-title">Damage dealt</h2>
        <Segmented
          label="Damage source"
          value={view}
          onChange={setView}
          options={[
            { value: "replay", label: "This replay", disabled: !model },
            { value: "mean", label: "Mean of trials", disabled: !sim },
          ]}
        />
      </header>
      {rows.length === 0 ? (
        <p className="palette-empty">Run a simulation to see who carried the fight.</p>
      ) : (
        <>
          <div className="damage-totals num">
            {[0, 1].map((team) => (
              <span key={team} className={`team-${team}`}>
                {names[team]} <b>{Math.round(totals[team]).toLocaleString()}</b>
                {seconds !== null && <i>{Math.round(totals[team] / seconds).toLocaleString()} dps</i>}
              </span>
            ))}
          </div>
          <ul className="damage-list" onPointerLeave={() => onFocus(null)}>
            {rows.map((row) => (
              <li key={row.key} className={`damage-row team-${row.team}${row.dead ? " dead" : ""}`} onPointerEnter={() => onFocus(row.uid)}>
                <ChampIcon data={data} id={row.championId} size={26} />
                <span className="damage-name">
                  {row.name}
                  <span className="damage-star">{"★".repeat(Math.max(1, Math.min(3, row.star)))}</span>
                </span>
                <span className="damage-value num">{Math.round(row.damage).toLocaleString()}</span>
                <span className="damage-bar">
                  <span style={{ width: `${(row.damage / max) * 100}%` }} />
                </span>
                <span className="damage-detail num">{row.detail}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ transport */

export type StageMode = "board" | "replay" | "capture";

export interface ExportState {
  busy: boolean;
  progress: number;
  error: string | null;
}

export function Transport({
  playback,
  mode,
  hasCapture,
  hasTrace,
  canSplit,
  exporting,
  onMode,
  onExport,
  onCancelExport,
}: {
  playback: Playback;
  mode: StageMode;
  hasCapture: boolean;
  hasTrace: boolean;
  canSplit: boolean;
  exporting: ExportState;
  onMode: (mode: StageMode) => void;
  onExport: (kind: "replay" | "split") => void;
  onCancelExport: () => void;
}) {
  const snap = usePlayback(playback);
  const exportButton = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const seconds = snap.tick * snap.dt;
  const total = snap.total * snap.dt;
  const deaths = useMemo(() => {
    const model = playback.model;
    if (!model) return [];
    return [...model.deathTick.entries()].map(([uid, tick]) => ({ tick, team: model.units.get(uid)?.team === 1 ? 1 : 0 }));
    // The model changes together with `snap.hasTrace` / `snap.total`.
  }, [playback, snap.total, snap.hasTrace]);

  const modes: Array<{ value: StageMode; label: string; disabled?: boolean; title?: string }> = [
    { value: "board", label: "Board", title: "Edit the boards" },
    { value: "replay", label: "Replay", disabled: !hasTrace, title: "Watch the simulated fight" },
  ];
  if (hasCapture) modes.unshift({ value: "capture", label: "Capture", title: "Screenshot and grid overlay" });

  return (
    <div className="transport">
      <Segmented label="Stage view" className="mode-seg" value={mode} onChange={onMode} options={modes} />

      <div className={`transport-play${mode === "replay" ? "" : " is-off"}`}>
        <button
          type="button"
          className="play-btn"
          title={snap.playing ? "Pause (Space)" : "Play (Space)"}
          aria-label={snap.playing ? "Pause" : "Play"}
          disabled={!hasTrace}
          onClick={() => {
            if (mode !== "replay") onMode("replay");
            playback.toggle();
          }}
        >
          {snap.playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <div className="scrub">
          <input
            type="range"
            min={0}
            max={snap.total}
            step={1}
            value={Math.round(snap.tick)}
            disabled={!hasTrace}
            aria-label="Replay position"
            aria-valuetext={`${seconds.toFixed(1)} seconds of ${total.toFixed(1)}`}
            style={{ "--progress": snap.total > 0 ? snap.tick / snap.total : 0 } as React.CSSProperties}
            onChange={(event) => {
              if (mode !== "replay") onMode("replay");
              playback.seek(Number(event.target.value));
            }}
          />
          <div className="scrub-marks" aria-hidden="true">
            {deaths.map((death, i) => (
              <span key={i} className={`team-${death.team}`} style={{ left: `${(death.tick / Math.max(1, snap.total)) * 100}%` }} />
            ))}
          </div>
        </div>
        <span className="clock num">
          {hasTrace ? seconds.toFixed(1) : "0.0"}
          <i>/</i>
          {hasTrace ? total.toFixed(1) : "0.0"} s
        </span>
        <label className="speed-pick" title="Playback speed">
          <span className="sr-only">Playback speed</span>
          <select value={snap.speed} onChange={(event) => playback.setSpeed(Number(event.target.value))}>
            {SPEEDS.map((speed) => (
              <option key={speed} value={speed}>
                {speed}×
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="transport-end">
        {exporting.busy ? (
          <button type="button" className="btn btn-quiet export-busy" onClick={onCancelExport} title="Cancel export">
            <span className="export-meter" style={{ "--progress": exporting.progress } as React.CSSProperties} aria-hidden="true" />
            <span className="num">{Math.round(exporting.progress * 100)}%</span>
            <X size={13} aria-hidden="true" />
          </button>
        ) : (
          <button
            ref={exportButton}
            type="button"
            className="btn btn-quiet"
            disabled={!hasTrace}
            aria-expanded={menu}
            onClick={() => (canSplit ? setMenu((v) => !v) : onExport("replay"))}
            title="Download the replay as an animated GIF (G)"
          >
            <Download size={14} aria-hidden="true" />
            <span className="export-label">Export GIF</span>
          </button>
        )}
        {menu && (
          <Popover anchor={exportButton.current} onClose={() => setMenu(false)} label="Export GIF" width={236} align="end">
            <div className="menu">
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setMenu(false);
                  onExport("replay");
                }}
              >
                <b>This replay</b>
                <span>The fight on the board right now</span>
              </button>
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setMenu(false);
                  onExport("split");
                }}
              >
                <b>Before vs after</b>
                <span>Side by side with the fight before your last applied play</span>
              </button>
            </div>
          </Popover>
        )}
      </div>
      {exporting.error && (
        <p className="transport-error" role="alert">
          {exporting.error}
        </p>
      )}
    </div>
  );
}

export function ShortcutList() {
  const rows: Array<[string, string]> = [
    ["Space", "Play or pause the replay"],
    ["R", "Re-simulate with a fresh seed"],
    ["O", "Find winning plays"],
    ["S", "Swap top and bottom boards (optimize opponent)"],
    ["M", "Mirror your board"],
    ["B", "Switch between board and replay"],
    ["G", "Export the replay as a GIF"],
    ["/", "Search champions"],
    ["⌘Z", "Undo (⇧⌘Z to redo)"],
    ["⌘V", "Paste a screenshot"],
    [", .", "Step the replay one tick back or forward"],
    ["← → ↑ ↓", "Walk the hexes (Shift carries the unit)"],
    ["1 2 3", "Set the selected unit's star level"],
    ["Delete", "Remove the selected unit"],
  ];
  return (
    <dl className="shortcuts">
      {rows.map(([key, text]) => (
        <div key={key}>
          <dt>
            <Kbd>{key}</Kbd>
          </dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}
