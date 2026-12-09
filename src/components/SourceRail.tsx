import { ClipboardPaste, ExternalLink, Film, ImageUp, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { NASHMAX } from "../brand";
import type { SampleFight } from "../data/sampleFights";
import type { GameData } from "../data/schema";
import type { BoardPayload, ProPreset } from "../engine/types";
import type { FightSource } from "../state/store";
import { RiotNotice } from "./Brand";
import { Kbd, Segmented } from "./primitives";
import { TraitList } from "./StagePanels";

export interface CaptureInfo {
  kind: "image" | "video";
  url: string;
  name: string;
  width: number;
  height: number;
}

export type RailTab = "fights" | "capture";
type ResultFilter = "all" | "upsets" | "lost";

export function SourceRail({
  data,
  tab,
  onTab,
  source,
  samples,
  odds,
  scan,
  capture,
  captureNote,
  boardA,
  yourName,
  onPreset,
  onSample,
  onFiles,
  onClearCapture,
  onShowCapture,
  onRequestScan,
}: {
  data: GameData;
  tab: RailTab;
  onTab: (tab: RailTab) => void;
  source: FightSource;
  samples: SampleFight[];
  /** Sim win rate for Team A per preset id, as the background scan fills it in. */
  odds: Record<string, number>;
  scan: { done: number; total: number; active: boolean };
  capture: CaptureInfo | null;
  captureNote: string | null;
  boardA: BoardPayload;
  yourName: string;
  onPreset: (preset: ProPreset) => void;
  onSample: (sample: SampleFight) => void;
  onFiles: (files: FileList | File[]) => void;
  onClearCapture: () => void;
  onShowCapture: () => void;
  onRequestScan: () => void;
}) {
  const presets = data.presets;
  const [stage, setStage] = useState<number>(0);
  const [result, setResult] = useState<ResultFilter>("all");
  const [player, setPlayer] = useState("");
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);

  const stages = useMemo(() => [...new Set(presets.map((p) => p.stage_num))].sort((a, b) => a - b), [presets]);
  const players = useMemo(() => [...new Set(presets.flatMap((p) => [p.team_a_name, p.team_b_name]).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [presets]);

  const isUpset = (preset: ProPreset): boolean | null => {
    const rate = odds[preset.id];
    if (rate === undefined) return null;
    return (rate >= 0.5 ? "A" : "B") !== preset.real_winner;
  };

  const shown = presets.filter((preset) => {
    if (stage !== 0 && preset.stage_num !== stage) return false;
    if (player && preset.team_a_name !== player && preset.team_b_name !== player) return false;
    if (result === "lost" && preset.real_winner !== "B") return false;
    if (result === "upsets" && isUpset(preset) !== true) return false;
    return true;
  });

  return (
    <aside className="rail rail-left" aria-label="Fight sources">
      <Segmented
        label="Fight source"
        className="rail-tabs"
        value={tab}
        onChange={onTab}
        options={[
          { value: "fights", label: presets.length > 0 ? `Pro fights · ${presets.length}` : "Fights" },
          { value: "capture", label: "Screenshot" },
        ]}
      />

      {tab === "fights" ? (
        <div className="rail-body">
          {presets.length > 0 && (
            <div className="filters">
              <div className="filter-row">
                <div className="chips" role="radiogroup" aria-label="Filter by stage">
                  <button type="button" role="radio" aria-checked={stage === 0} className="chip" onClick={() => setStage(0)}>
                    All
                  </button>
                  {stages.map((value) => (
                    <button key={value} type="button" role="radio" aria-checked={stage === value} className="chip num" onClick={() => setStage(stage === value ? 0 : value)}>
                      {value}
                    </button>
                  ))}
                </div>
              </div>
              <div className="filter-row">
                <label className="field field-select">
                  <span className="sr-only">Filter by result</span>
                  <select
                    value={result}
                    onChange={(event) => {
                      const next = event.target.value as ResultFilter;
                      setResult(next);
                      if (next === "upsets") onRequestScan();
                    }}
                  >
                    <option value="all">Any result</option>
                    <option value="upsets">Upsets (sim favourite lost)</option>
                    <option value="lost">Team A lost the VOD</option>
                  </select>
                </label>
                <label className="field field-select">
                  <span className="sr-only">Filter by player</span>
                  <select value={player} onChange={(event) => setPlayer(event.target.value)}>
                    <option value="">Any player</option>
                    {players.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {result === "upsets" && scan.total > 0 && scan.done < scan.total && (
                <p className="scan-note num" role="status">
                  Simulating presets to find upsets… {scan.done}/{scan.total}
                </p>
              )}
            </div>
          )}

          <div className="fight-scroll">
            {presets.length > 0 && shown.length === 0 && (
              <p className="rail-empty">
                No fight matches these filters.{" "}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setStage(0);
                    setResult("all");
                    setPlayer("");
                  }}
                >
                  Clear filters
                </button>
              </p>
            )}
            {shown.length > 0 && (
              <ul className="fight-list">
                {shown.map((preset) => {
                  const selected = source.kind === "preset" && source.presetId === preset.id;
                  const rate = odds[preset.id];
                  const upset = isUpset(preset);
                  return (
                    <li key={preset.id} className={`fight${selected ? " selected" : ""}`}>
                      <button type="button" className="fight-main" aria-current={selected} onClick={() => onPreset(preset)}>
                        <span className="fight-stage num">{preset.stage}</span>
                        <span className="fight-text">
                          <span className="fight-title">{preset.title}</span>
                          <span className="fight-sub">
                            <span className={preset.real_winner === "A" ? "won" : ""}>{preset.team_a_name}</span>
                            <i>v</i>
                            <span className={preset.real_winner === "B" ? "won" : ""}>{preset.team_b_name}</span>
                          </span>
                        </span>
                        <span className="fight-odds">
                          {rate !== undefined && (
                            <span className="odds-bar" style={{ "--share": rate } as React.CSSProperties} title={`Sim: Team A ${Math.round(rate * 100)}%`} />
                          )}
                          {upset === true && <span className="tag tag-brass">upset</span>}
                          {upset === null && preset.is_decisive === false && <span className="tag">close</span>}
                        </span>
                      </button>
                      {preset.vod_url && (
                        <a className="fight-vod" href={preset.vod_url} target="_blank" rel="noreferrer noopener" title="Open the Twitch VOD at this fight" aria-label={`Twitch VOD for ${preset.title}`}>
                          <ExternalLink size={13} />
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {presets.length === 0 && (
              <p className="rail-empty" title={data.presetsError ?? undefined}>
                The verified pro VOD fights are not published with this build yet. The studio samples below are hand-built boards, not real games.
              </p>
            )}
            {samples.length > 0 && (
              <>
                <h2 className="rail-label rail-label-inset">Studio samples</h2>
                <ul className="fight-list">
                  {samples.map((sample) => {
                    const selected = source.kind === "sample" && source.presetId === sample.id;
                    return (
                      <li key={sample.id} className={`fight${selected ? " selected" : ""}`}>
                        <button type="button" className="fight-main" aria-current={selected} onClick={() => onSample(sample)}>
                          <span className="fight-stage num">{sample.stage}</span>
                          <span className="fight-text">
                            <span className="fight-title">{sample.title}</span>
                            <span className="fight-sub">{sample.note}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            {NASHMAX && <RiotNotice />}
          </div>
        </div>
      ) : (
        <div className="rail-body">
          <div className="capture-intro">
            <div className="dropzone">
              <ClipboardPaste size={18} aria-hidden="true" />
              <p>
                Paste a screenshot with <Kbd>⌘V</Kbd>, or drop an image or clip anywhere on the page.
              </p>
              <div className="dropzone-actions">
                <button type="button" className="btn btn-quiet" onClick={() => imageInput.current?.click()}>
                  <ImageUp size={14} aria-hidden="true" /> Open image
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => videoInput.current?.click()}>
                  <Film size={14} aria-hidden="true" /> Open clip
                </button>
              </div>
              <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => event.target.files && onFiles(event.target.files)} />
              <input ref={videoInput} type="file" accept="video/mp4,video/webm" hidden onChange={(event) => event.target.files && onFiles(event.target.files)} />
            </div>

            {capture ? (
              <div className="capture-card">
                <button type="button" className="capture-thumb" onClick={onShowCapture} title="Show the capture on the stage">
                  {capture.kind === "image" ? <img src={capture.url} alt="" /> : <video src={capture.url} muted preload="metadata" />}
                </button>
                <div className="capture-meta">
                  <span className="capture-name" title={capture.name}>
                    {capture.name}
                  </span>
                  <span className="capture-size num">
                    {capture.kind === "video" ? "clip" : "image"} · {capture.width}×{capture.height}
                  </span>
                  {captureNote && <span className="capture-note">{captureNote}</span>}
                </div>
                <button type="button" className="icon-btn" aria-label="Remove capture" title="Remove capture" onClick={onClearCapture}>
                  <Trash2 size={14} />
                </button>
              </div>
            ) : (
              <ol className="capture-steps">
                <li>Line the hex grid up with the board by dragging its four corners.</li>
                <li>Detect units. Each one shows how sure the match is.</li>
                <li>Click any unit to correct it, then simulate.</li>
              </ol>
            )}
            <p className="rail-fine">
              Everything stays in this browser tab. Detection matches champion portraits, so it is most reliable on planner and overlay screenshots; raw in-game frames give a first draft to correct.
            </p>
          </div>
        </div>
      )}

      <TraitList data={data} board={boardA} team={0} title={`${yourName} traits`} />
    </aside>
  );
}
