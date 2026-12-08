import { Lightbulb, Plus, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent } from "react";
import { costVar, type GameData, type SchemaChampion } from "../data/schema";
import type { BoardPayload, Star } from "../engine/types";
import { slotLabel, type Team } from "../lib/hex";
import { confKey, spotlightOf, suggestSlot, unitAt, type FightAction, type Selection } from "../state/store";
import type { Detection } from "../cv/boardDetector";
import { ChampIcon, ItemIcon, Popover, Segmented } from "./primitives";

const ITEM_GROUPS: Array<{ kind: string; label: string }> = [
  { kind: "completed", label: "Completed" },
  { kind: "radiant", label: "Radiant" },
  { kind: "artifact", label: "Artifacts" },
  { kind: "emblem", label: "Emblems" },
  { kind: "support", label: "Support" },
  { kind: "tactician", label: "Tactician" },
  { kind: "component", label: "Components" },
];

const TEAM_NAME = ["Your board", "Opponent"] as const;

export function UnitPanel({
  data,
  boards,
  selection,
  confidence,
  detections,
  paletteTeam,
  searchRef,
  dispatch,
  onPaletteTeam,
  onPaletteDrag,
}: {
  data: GameData;
  boards: [BoardPayload, BoardPayload];
  selection: Selection | null;
  confidence: Record<string, number>;
  detections: Detection[];
  paletteTeam: Team;
  searchRef: React.RefObject<HTMLInputElement | null>;
  dispatch: Dispatch<FightAction>;
  onPaletteTeam: (team: Team) => void;
  onPaletteDrag: (championId: number, event: ReactPointerEvent) => void;
}) {
  const unit = selection ? unitAt(boards[selection.team], selection.slot) : undefined;
  const [swapping, setSwapping] = useState(false);
  useEffect(() => setSwapping(false), [selection?.team, selection?.slot]);

  if (selection && unit && !swapping) {
    return (
      <UnitInspector
        data={data}
        board={boards[selection.team]}
        team={selection.team}
        slot={selection.slot}
        confidence={confidence[confKey(selection.team, selection.slot)]}
        detection={detections.find((d) => d.team === selection.team && d.slot === selection.slot)}
        dispatch={dispatch}
        onSwap={() => setSwapping(true)}
      />
    );
  }

  const team = selection?.team ?? paletteTeam;
  const board = boards[team];
  const place = (champion: SchemaChampion) => {
    const slot = selection ? selection.slot : suggestSlot(board, champion.role === "Tank" || champion.stats.range <= 1);
    if (slot === null) return;
    dispatch({ type: "place", team, slot, championId: champion.id });
  };

  return (
    <section className="unit-panel" aria-label="Add a champion">
      <header className="unit-add-head">
        <h2 className="serif-title">
          {selection ? (
            <>
              {unit ? "Replace the unit on " : "Add to "}
              <span className={`hex-ref team-${team}`}>{slotLabel(selection.slot)}</span>
            </>
          ) : (
            "Add a champion"
          )}
        </h2>
        {!selection && (
          <Segmented
            label="Board to add to"
            value={paletteTeam}
            onChange={onPaletteTeam}
            options={[
              { value: 0 as Team, label: "Yours" },
              { value: 1 as Team, label: "Opponent" },
            ]}
          />
        )}
        {selection && (
          <button type="button" className="btn btn-quiet" onClick={() => (swapping ? setSwapping(false) : dispatch({ type: "select", selection: null }))}>
            {swapping ? "Back" : "Done"}
          </button>
        )}
      </header>
      {selection && !unit && <SummonRow data={data} board={board} team={team} slot={selection.slot} dispatch={dispatch} />}
      <ChampionPalette data={data} board={board} team={team} searchRef={searchRef} onPick={place} onDrag={onPaletteDrag} />
    </section>
  );
}

/* ------------------------------------------------------------------ palette */

function ChampionPalette({
  data,
  board,
  team,
  searchRef,
  onPick,
  onDrag,
}: {
  data: GameData;
  board: BoardPayload;
  team: Team;
  searchRef: React.RefObject<HTMLInputElement | null>;
  onPick: (champion: SchemaChampion) => void;
  onDrag: (championId: number, event: ReactPointerEvent) => void;
}) {
  const [query, setQuery] = useState("");
  const [cost, setCost] = useState<number>(0);
  const press = useRef<{ id: number; x: number; y: number } | null>(null);
  const fielded = useMemo(() => new Set(board.units.map((u) => u.champion_id)), [board]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.roster.filter((champ) => {
      if (cost !== 0 && (cost === 7 ? champ.cost < 7 : champ.cost !== cost)) return false;
      if (!q) return true;
      if (champ.name.toLowerCase().includes(q)) return true;
      return champ.traits.some((id) => data.traits.get(id)?.name.toLowerCase().includes(q));
    });
  }, [data, query, cost]);

  const costs = useMemo(() => [...new Set(data.roster.map((c) => (c.cost >= 7 ? 7 : c.cost)))].sort((a, b) => a - b), [data]);

  return (
    <div className="palette">
      <div className="palette-tools">
        <label className="field field-search">
          <Search size={14} aria-hidden="true" />
          <span className="sr-only">Search champions or traits</span>
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder="Champion or trait"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && matches[0]) onPick(matches[0]);
            }}
          />
        </label>
        <div className="cost-filter" role="radiogroup" aria-label="Filter by cost">
          <button type="button" role="radio" aria-checked={cost === 0} className="cost-pip all" onClick={() => setCost(0)}>
            All
          </button>
          {costs.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={cost === value}
              className="cost-pip"
              style={{ "--cost": costVar(value) } as React.CSSProperties}
              onClick={() => setCost(cost === value ? 0 : value)}
            >
              {value}
            </button>
          ))}
        </div>
      </div>
      {matches.length === 0 ? (
        <p className="palette-empty">No champion or trait matches “{query}”.</p>
      ) : (
        <ul className="palette-list">
          {matches.map((champ) => (
            <li key={champ.id}>
              <button
                type="button"
                className={`palette-row team-${team}${fielded.has(champ.id) ? " fielded" : ""}`}
                style={{ "--cost": costVar(champ.cost) } as React.CSSProperties}
                onClick={() => onPick(champ)}
                onPointerDown={(event) => {
                  if (event.button === 0) press.current = { id: champ.id, x: event.clientX, y: event.clientY };
                }}
                onPointerMove={(event) => {
                  const start = press.current;
                  if (start && start.id === champ.id && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) {
                    press.current = null;
                    onDrag(champ.id, event);
                  }
                }}
                onPointerUp={() => (press.current = null)}
                onPointerLeave={() => (press.current = null)}
              >
                <ChampIcon data={data} id={champ.id} size={30} />
                <span className="palette-name">{champ.name}</span>
                <span className="palette-traits">
                  {champ.traits
                    .map((id) => data.traits.get(id)?.name)
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="palette-cost">{champ.cost}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ inspector */

function UnitInspector({
  data,
  board,
  team,
  slot,
  confidence,
  detection,
  dispatch,
  onSwap,
}: {
  data: GameData;
  board: BoardPayload;
  team: Team;
  slot: number;
  confidence: number | undefined;
  detection: Detection | undefined;
  dispatch: Dispatch<FightAction>;
  onSwap: () => void;
}) {
  const unit = unitAt(board, slot)!;
  const champ = data.champions.get(unit.champion_id);
  const addButton = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const spotlight = spotlightOf(board) === slot;

  return (
    <section className="unit-panel" aria-label="Unit inspector">
      <header className="inspector-head" style={{ "--cost": champ ? costVar(champ.cost) : "var(--ink-3)" } as React.CSSProperties}>
        <ChampIcon data={data} id={unit.champion_id} size={52} />
        <div className="inspector-id">
          <h2 className="serif-title">{champ?.name ?? `Champion ${unit.champion_id}`}</h2>
          <p className="inspector-meta">
            <span className={`hex-ref team-${team}`}>{slotLabel(slot)}</span>
            <span>{TEAM_NAME[team]}</span>
            {champ && <span>{champ.cost}-cost {champ.role.toLowerCase()}</span>}
          </p>
        </div>
        <button type="button" className="icon-btn" title="Remove unit (Delete)" aria-label="Remove unit" onClick={() => dispatch({ type: "remove", team, slot })}>
          <Trash2 size={15} />
        </button>
      </header>

      {confidence !== undefined && (
        <div className={`notice ${confidence >= 0.75 ? "notice-gain" : "notice-brass"} detect-note`}>
          <span>
            Read from the screenshot at <b className="num">{Math.round(confidence * 100)}%</b> confidence.
            {detection && detection.alternatives.length > 0 ? " If it is wrong, pick the right one:" : ""}
          </span>
          {detection && detection.alternatives.length > 0 && (
            <div className="detect-alts">
              {detection.alternatives.slice(0, 3).map((alt) => (
                <button key={alt.championId} type="button" className="chip-btn" onClick={() => dispatch({ type: "place", team, slot, championId: alt.championId })}>
                  <ChampIcon data={data} id={alt.championId} size={20} />
                  {alt.name}
                </button>
              ))}
            </div>
          )}
          <div className="detect-actions">
            <button type="button" className="btn btn-quiet" onClick={() => dispatch({ type: "confirm", team, slot })}>
              Looks right
            </button>
            <button type="button" className="btn btn-quiet" onClick={onSwap}>
              Choose another
            </button>
          </div>
        </div>
      )}

      <div className="inspector-row">
        <span className="row-label">Star level</span>
        <Segmented
          label="Star level"
          className="stars-seg"
          value={unit.star}
          onChange={(star) => dispatch({ type: "star", team, slot, star: star as Star })}
          options={[1, 2, 3].map((n) => ({ value: n as Star, label: `${n}★`, title: `Set ${n} star (press ${n})` }))}
        />
      </div>

      <div className="inspector-row">
        <span className="row-label">Items</span>
        <div className="item-slots">
          {unit.items.map((itemId, index) => (
            <button
              key={`${itemId}-${index}`}
              type="button"
              className="item-slot filled"
              title={`Remove ${data.items.get(itemId)?.name ?? "item"}`}
              aria-label={`Remove ${data.items.get(itemId)?.name ?? "item"}`}
              onClick={() => dispatch({ type: "removeItem", team, slot, index })}
            >
              <ItemIcon data={data} id={itemId} size={30} />
              <X size={11} className="item-remove" aria-hidden="true" />
            </button>
          ))}
          {unit.items.length < 3 && (
            <button ref={addButton} type="button" className="item-slot add" aria-label="Add an item" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
              <Plus size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {unit.items.length > 0 && <p className="item-names">{unit.items.map((id) => data.items.get(id)?.name ?? `Item ${id}`).join(" · ")}</p>}

      {picking && (
        <Popover anchor={addButton.current} onClose={() => setPicking(false)} label="Choose an item" width={316} align="end">
          <ItemPicker
            data={data}
            onPick={(itemId) => {
              dispatch({ type: "addItem", team, slot, itemId });
              if (unit.items.length >= 2) setPicking(false);
            }}
          />
        </Popover>
      )}

      {champ && (
        <dl className="stat-grid">
          <div>
            <dt>Health</dt>
            <dd>{Math.round(champ.stats.hp * [1, 1.8, 3.24][unit.star - 1])}</dd>
          </div>
          <div>
            <dt>Attack</dt>
            <dd>{Math.round(champ.stats.ad * [1, 1.5, 2.25][unit.star - 1])}</dd>
          </div>
          <div>
            <dt>Range</dt>
            <dd>{champ.stats.range}</dd>
          </div>
          <div>
            <dt>Mana</dt>
            <dd>
              {champ.stats.initial_mana}/{champ.stats.mana}
            </dd>
          </div>
        </dl>
      )}
      {champ && (
        <p className="inspector-traits">
          {champ.traits.map((id) => (
            <span key={id} className="trait-tag">
              {data.traits.get(id)?.name ?? `Trait ${id}`}
            </span>
          ))}
          {champ.ability?.name && <span className="ability-name">{champ.ability.name}</span>}
        </p>
      )}

      <div className="inspector-row inspector-toggle">
        <label className="switch">
          <input type="checkbox" checked={spotlight} onChange={(event) => dispatch({ type: "spotlight", team, slot: event.target.checked ? slot : null })} />
          <span className="switch-track" aria-hidden="true" />
          <span className="switch-label">
            <Lightbulb size={13} aria-hidden="true" /> Spotlight hex
          </span>
        </label>
        <span className="row-hint">{spotlight ? "Manager spotlight is pinned here." : "Otherwise the engine picks the carry."}</span>
      </div>

      <footer className="inspector-foot">
        <button type="button" className="btn btn-quiet" onClick={onSwap}>
          Change champion
        </button>
        <span className="row-hint">Drag to move · drag off the board to remove</span>
      </footer>
    </section>
  );
}

function ItemPicker({ data, onPick }: { data: GameData; onPick: (itemId: number) => void }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const q = query.trim().toLowerCase();
  const groups = ITEM_GROUPS.map((group) => ({
    ...group,
    items: data.equippable.filter((item) => item.kind === group.kind && (!q || item.name.toLowerCase().includes(q))),
  })).filter((group) => group.items.length > 0);
  const first = groups[0]?.items[0];
  return (
    <div className="picker">
      <label className="field field-search">
        <Search size={14} aria-hidden="true" />
        <span className="sr-only">Search items</span>
        <input
          ref={input}
          type="search"
          value={query}
          placeholder="Search items"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && first) onPick(first.id);
          }}
        />
      </label>
      <div className="picker-scroll">
        {groups.length === 0 && <p className="palette-empty">No item matches “{query}”.</p>}
        {groups.map((group) => (
          <div key={group.kind} className="picker-group">
            <h3>{group.label}</h3>
            <div className="item-grid">
              {group.items.map((item) => (
                <button key={item.id} type="button" className="item-cell" title={item.name} aria-label={item.name} onClick={() => onPick(item.id)}>
                  <ItemIcon data={data} id={item.id} size={30} />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Empty hex: optionally reserve it for a trait summon (instruments and the like). */
function SummonRow({ data, board, team, slot, dispatch }: { data: GameData; board: BoardPayload; team: Team; slot: number; dispatch: Dispatch<FightAction> }) {
  const existing = board.trait_summon_slots?.find((s) => s.slot === slot);
  const traits = useMemo(() => data.schema.traits.filter((t) => !t.unique).sort((a, b) => a.name.localeCompare(b.name)), [data]);
  const [traitId, setTraitId] = useState<number>(existing?.trait_id ?? traits[0]?.id ?? 0);
  const [name, setName] = useState(existing?.name ?? "");
  useEffect(() => {
    setTraitId(existing?.trait_id ?? traits[0]?.id ?? 0);
    setName(existing?.name ?? "");
  }, [existing, traits, slot]);

  return (
    <details className="summon-row" open={!!existing}>
      <summary>Trait summon slot{existing ? `: ${existing.name}` : ""}</summary>
      <p className="row-hint">Reserve this hex for a trait's placeable summon. Leave empty to let the engine place it.</p>
      <div className="summon-fields">
        <label className="field">
          <span className="sr-only">Trait</span>
          <select value={traitId} onChange={(event) => setTraitId(Number(event.target.value))}>
            {traits.map((trait) => (
              <option key={trait.id} value={trait.id}>
                {trait.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="sr-only">Summon name</span>
          <input type="text" value={name} placeholder="Summon name" onChange={(event) => setName(event.target.value)} />
        </label>
      </div>
      <div className="summon-actions">
        <button
          type="button"
          className="btn btn-quiet"
          disabled={!name.trim()}
          onClick={() => dispatch({ type: "summon", team, slot, placement: { trait_id: traitId, name: name.trim() } })}
        >
          {existing ? "Update" : "Reserve hex"}
        </button>
        {existing && (
          <button type="button" className="btn btn-quiet" onClick={() => dispatch({ type: "summon", team, slot, placement: null })}>
            Clear
          </button>
        )}
      </div>
    </details>
  );
}
