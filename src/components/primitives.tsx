import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { costVar, monogram, type GameData } from "../data/schema";

/* ------------------------------------------------------------------ portraits */

const failed = new Set<string>();

function useImage(url: string | null): { src: string | null; onError: () => void } {
  const [, bump] = useState(0);
  const src = url && !failed.has(url) ? url : null;
  return {
    src,
    onError: () => {
      if (url) failed.add(url);
      bump((n) => n + 1);
    },
  };
}

/** Square portrait with a cost-coloured edge; falls back to a monogram tile when the icon is missing. */
export function ChampIcon({ data, id, size = 32, className = "" }: { data: GameData; id: number; size?: number; className?: string }) {
  const champ = data.champions.get(id);
  const { src, onError } = useImage(data.champIcon(id));
  const style = { "--size": `${size}px`, "--cost": champ ? costVar(champ.cost) : "var(--ink-3)" } as CSSProperties;
  return (
    <span className={`portrait ${className}`} style={style} aria-hidden="true">
      {src ? <img src={src} alt="" loading="lazy" draggable={false} onError={onError} /> : <span className="portrait-mono">{monogram(champ?.name ?? "?")}</span>}
    </span>
  );
}

export function ItemIcon({ data, id, size = 22, className = "" }: { data: GameData; id: number; size?: number; className?: string }) {
  const item = data.items.get(id);
  const { src, onError } = useImage(data.itemIcon(id));
  return (
    <span className={`item-icon ${className}`} style={{ "--size": `${size}px` } as CSSProperties} title={item?.name} aria-hidden="true">
      {src ? <img src={src} alt="" loading="lazy" draggable={false} onError={onError} /> : <span className="item-mono">{monogram(item?.name ?? "?")}</span>}
    </span>
  );
}

/* ------------------------------------------------------------------ controls */

export interface SegmentOption<T extends string | number> {
  value: T;
  label: ReactNode;
  title?: string;
  disabled?: boolean;
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
  className = "",
}: {
  options: Array<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div className={`segmented ${className}`} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          title={option.title}
          disabled={option.disabled}
          className="segment"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

/* ------------------------------------------------------------------ popover */

/**
 * Anchored panel rendered in a portal with fixed positioning, so it is never clipped by
 * a scrolling rail. Closes on outside press, Escape, or scroll of the anchor's ancestors.
 */
export function Popover({
  anchor,
  onClose,
  children,
  align = "start",
  label,
  width = 300,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  children: ReactNode;
  align?: "start" | "end";
  label: string;
  width?: number;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; maxHeight: number } | null>(null);

  useLayoutEffect(() => {
    if (!anchor) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const margin = 8;
      const below = window.innerHeight - rect.bottom - margin * 2;
      const above = rect.top - margin * 2;
      const openBelow = below >= 260 || below >= above;
      const maxHeight = Math.max(180, Math.min(440, openBelow ? below : above));
      const wanted = align === "end" ? rect.right - width : rect.left;
      const left = Math.max(margin, Math.min(window.innerWidth - width - margin, wanted));
      const top = openBelow ? rect.bottom + 6 : Math.max(margin, rect.top - 6 - Math.min(maxHeight, panel.current?.offsetHeight ?? maxHeight));
      setPosition({ left, top, maxHeight });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor, align, width]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || anchor?.contains(target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        anchor?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, onClose]);

  if (!anchor) return null;
  return createPortal(
    <div
      ref={panel}
      className="popover"
      role="dialog"
      aria-label={label}
      style={{ left: position?.left ?? -9999, top: position?.top ?? -9999, width, maxHeight: position?.maxHeight, visibility: position ? "visible" : "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ misc */

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="skeleton" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="skeleton-line" style={{ width: `${88 - ((i * 23) % 40)}%` }} />
      ))}
    </div>
  );
}

export function pct(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

export function signedPct(value: number, digits = 1): string {
  const v = value * 100;
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}%`;
}
