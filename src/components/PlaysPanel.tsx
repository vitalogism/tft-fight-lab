import { ArrowRight, ArrowUpDown, Check, Crosshair, Move, RefreshCw, Sparkles, Swords } from "lucide-react";
import type { OptimizeFightResult, Suggestion, SuggestionCategory } from "../engine/types";
import { Kbd, Skeleton, pct, signedPct } from "./primitives";

export type OptimizeState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "error"; message: string }
  | { status: "done"; result: OptimizeFightResult; stale: boolean };

const GROUPS: Array<{ category: SuggestionCategory; title: string; empty: string; icon: typeof Move }> = [
  { category: "positioning", title: "Positioning", empty: "No reposition beat the current line-up.", icon: Move },
  { category: "items", title: "Item swaps", empty: "No item change moved the odds.", icon: Swords },
  { category: "upgrade", title: "Key upgrades", empty: "No single upgrade moved the odds.", icon: Sparkles },
];

export function PlaysPanel({
  state,
  canRun,
  names,
  baseline,
  activeId,
  pinnedId,
  appliedId,
  onRun,
  onSwap,
  onSwapAndOptimize,
  onHover,
  onPin,
  onApply,
}: {
  state: OptimizeState;
  canRun: boolean;
  names: [string, string];
  baseline: number | null;
  activeId: string | null;
  pinnedId: string | null;
  appliedId: string | null;
  onRun: () => void;
  onSwap: () => void;
  onSwapAndOptimize: () => void;
  onHover: (suggestion: Suggestion | null) => void;
  onPin: (suggestion: Suggestion | null) => void;
  onApply: (suggestion: Suggestion) => void;
}) {
  const running = state.status === "running";
  const result = state.status === "done" ? state.result : null;
  const stale = state.status === "done" && state.stale;
  const favored = baseline !== null && baseline >= 0.6;

  return (
    <section className="plays" aria-labelledby="plays-title">
      <header className="plays-head">
        <h2 id="plays-title" className="serif-title">
          What could have won this fight?
        </h2>
        <div className="plays-side" role="group" aria-label="Board being optimized">
          <button type="button" className="plays-side-btn active" aria-pressed={true} disabled title={`Currently optimizing ${names[0]} (bottom board)`}>
            <span className="team-dot team-0-dot" aria-hidden="true" />
            <span className="plays-side-name">{names[0]}</span>
          </button>
          <button
            type="button"
            className="plays-side-btn"
            aria-pressed={false}
            disabled={!canRun || running}
            title={`Swap boards to optimize ${names[1]} instead (S)`}
            onClick={() => (result ? onSwapAndOptimize() : onSwap())}
          >
            <ArrowUpDown size={12} aria-hidden="true" />
            <span className="team-dot team-1-dot" aria-hidden="true" />
            <span className="plays-side-name">{names[1]}</span>
          </button>
        </div>
        <p className="plays-lede">
          {result && !stale
            ? `${result.candidates_tested.toLocaleString()} alternatives tested for ${names[0]} in ${(result.elapsed_ms / 1000).toFixed(1)} s. Best line reaches ${pct(result.best_win_rate, 0)}.`
            : `Search repositions, item swaps and upgrades for ${names[0]}, each re-simulated against ${names[1]}.`}
        </p>
        <button type="button" className="btn btn-brass plays-run" onClick={onRun} disabled={!canRun || running}>
          {running ? <RefreshCw size={15} className="spin" aria-hidden="true" /> : <Crosshair size={15} aria-hidden="true" />}
          <span>{running ? "Searching…" : result ? "Search again" : "Find winning plays"}</span>
          <Kbd>O</Kbd>
        </button>
      </header>

      <div className="plays-body" onPointerLeave={() => onHover(null)}>
        {running && (
          <div className="plays-loading" role="status">
            <Skeleton lines={5} />
            <span className="sr-only">Searching for winning plays</span>
          </div>
        )}

        {state.status === "error" && (
          <div className="notice notice-alert" role="alert">
            <strong>The search stopped.</strong>
            <span>{state.message}</span>
            <button type="button" className="btn btn-quiet" onClick={onRun}>
              Try again
            </button>
          </div>
        )}

        {state.status === "idle" && (
          <>
            {favored && canRun && (
              <div className="notice notice-brass">
                <strong>{names[0]} is already favoured ({pct(baseline, 0)}).</strong>
                <span>Swap boards to test counter-positioning that could let {names[1]} win.</span>
                <button type="button" className="btn btn-line" onClick={onSwapAndOptimize}>
                  <ArrowUpDown size={13} aria-hidden="true" />
                  <span>Swap &amp; optimize {names[1]}</span>
                </button>
              </div>
            )}
            <ol className="plays-howto">
              <li>
                <span className="howto-key">Positioning</span> mirrors, swaps and single moves, drawn as arrows on the board.
              </li>
              <li>
                <span className="howto-key">Item swaps</span> hands an item to a unit that uses it better.
              </li>
              <li>
                <span className="howto-key">Key upgrades</span> shows which star level would have mattered most.
              </li>
            </ol>
          </>
        )}

        {result && !running && (
          <>
            {stale && (
              <div className="notice notice-brass">
                <span>The board changed since this search. The cards below describe the earlier line-up.</span>
              </div>
            )}
            {result.suggestions.length === 0 && (
              <div className="notice">
                <strong>Nothing beat the current board.</strong>
                <span>
                  {baseline !== null && baseline > 0.85
                    ? `${names[0]} is already heavily favoured here. Swap boards to see if ${names[1]} has a counter-position.`
                    : "Within one move, one item swap or one upgrade, this line-up is as good as it gets. Try editing the board by hand or swapping sides."}
                </span>
                {canRun && (
                  <button type="button" className="btn btn-line" onClick={onSwapAndOptimize}>
                    <ArrowUpDown size={13} aria-hidden="true" />
                    <span>Swap &amp; optimize {names[1]}</span>
                  </button>
                )}
              </div>
            )}
            {GROUPS.map((group) => {
              const items = result.suggestions.filter((s) => s.category === group.category).sort((a, b) => b.delta_win_rate - a.delta_win_rate);
              if (result.suggestions.length === 0) return null;
              const Icon = group.icon;
              return (
                <div key={group.category} className="play-group">
                  <h3 className="play-group-title">
                    <Icon size={13} aria-hidden="true" />
                    {group.title}
                    <span className="play-group-count">{items.length}</span>
                  </h3>
                  {items.length === 0 ? (
                    <p className="play-empty">{group.empty}</p>
                  ) : (
                    <ul className="play-list">
                      {items.map((suggestion) => {
                        const active = activeId === suggestion.id;
                        const pinned = pinnedId === suggestion.id;
                        const applied = appliedId === suggestion.id;
                        return (
                          <li
                            key={suggestion.id}
                            className={`play${active ? " active" : ""}${pinned ? " pinned" : ""}${applied ? " applied" : ""}`}
                            onPointerEnter={() => onHover(suggestion)}
                          >
                            <button type="button" className="play-main" aria-pressed={pinned} onClick={() => onPin(pinned ? null : suggestion)} onFocus={() => onHover(suggestion)}>
                              <span className="play-delta">{signedPct(suggestion.delta_win_rate)}</span>
                              <span className="play-text">
                                <span className="play-title">{suggestion.title}</span>
                                <span className="play-swing">
                                  {pct(suggestion.new_win_rate - suggestion.delta_win_rate, 0)}
                                  <ArrowRight size={11} aria-hidden="true" />
                                  {pct(suggestion.new_win_rate, 0)}
                                </span>
                              </span>
                            </button>
                            <p className="play-reason">{suggestion.reason}</p>
                            <button type="button" className="btn btn-apply" onClick={() => onApply(suggestion)} disabled={applied || stale}>
                              {applied ? <Check size={13} aria-hidden="true" /> : null}
                              {applied ? "Applied" : "Apply & simulate"}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>
    </section>
  );
}
