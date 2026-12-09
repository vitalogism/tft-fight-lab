import { useEffect, useState } from "react";
import type { ProPreset } from "../engine/types";

/**
 * Live pro fights from the NashMax fight feed (twitch_bot/fight_feed.py): the newest fights from
 * `<feed>/api/fights`, then each new one from the Server-Sent Events stream `<feed>/api/fights/stream`.
 *
 * The feed address comes from `window.NASHMAX_CONFIG.feedBase` (the site's public config.js), a
 * `?feed=` override, or `VITE_FIGHT_FEED` at build time. With none set, or the feed unreachable, the
 * page keeps the presets it shipped with. The browser only ever reads; the feed is read-only.
 */
export function feedBase(): string | null {
  const fromQuery = new URLSearchParams(window.location.search).get("feed");
  const fromConfig = (window as unknown as { NASHMAX_CONFIG?: { feedBase?: string } }).NASHMAX_CONFIG?.feedBase;
  const base = (fromQuery || fromConfig || import.meta.env.VITE_FIGHT_FEED || "").trim().replace(/\/+$/, "");
  // HTTPS only, except a feed on this machine while developing.
  return /^https:\/\/[^/\s]+$/.test(base) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base) ? base : null;
}

function isPreset(value: unknown): value is ProPreset {
  const p = value as ProPreset;
  return (
    !!p && typeof p.id === "string" && typeof p.title === "string" && (p.real_winner === "A" || p.real_winner === "B") &&
    Array.isArray(p.board_a?.units) && Array.isArray(p.board_b?.units)
  );
}

function merge(incoming: ProPreset[], current: ProPreset[]): ProPreset[] {
  const seen = new Set(incoming.map((p) => p.id));
  return [...incoming, ...current.filter((p) => !seen.has(p.id))];
}

export function useFightFeed(initial: ProPreset[]): { presets: ProPreset[]; latest: ProPreset | null; live: boolean } {
  const [presets, setPresets] = useState(initial);
  const [latest, setLatest] = useState<ProPreset | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const base = feedBase();
    if (!base) return;
    let closed = false;
    fetch(`${base}/api/fights`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((list: unknown) => {
        if (!closed && Array.isArray(list)) setPresets((current) => merge(list.filter(isPreset), current));
      })
      .catch(() => undefined);
    const stream = new EventSource(`${base}/api/fights/stream`);
    stream.onopen = () => setLive(true);
    stream.onerror = () => setLive(false); // EventSource reconnects by itself and resumes from the last id
    stream.addEventListener("fight", (event) => {
      try {
        const fight: unknown = JSON.parse((event as MessageEvent<string>).data);
        if (!isPreset(fight)) return;
        setPresets((current) => (current.some((p) => p.id === fight.id) ? current : [fight, ...current]));
        setLatest(fight);
      } catch {
        /* A malformed event is ignored. */
      }
    });
    return () => {
      closed = true;
      stream.close();
    };
  }, []);

  return { presets, latest, live };
}
