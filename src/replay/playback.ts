import { useSyncExternalStore } from "react";
import type { TraceModel } from "./traceModel";

export const SPEEDS = [0.5, 1, 1.5, 2] as const;

export interface PlaybackSnapshot {
  /** Tick, coarsened so DOM readers re-render about 12 times a second. */
  tick: number;
  total: number;
  dt: number;
  playing: boolean;
  speed: number;
  ended: boolean;
  hasTrace: boolean;
}

/**
 * Replay clock. The canvas listens to every animation frame through `onFrame`; React reads
 * a throttled snapshot, so scrubbing and playback never re-render the tree at 60 Hz.
 */
export class Playback {
  model: TraceModel | null = null;
  tick = 0;
  playing = false;
  speed = 1;

  private raf = 0;
  private last = 0;
  private snapshot: PlaybackSnapshot = { tick: 0, total: 1, dt: 0.05, playing: false, speed: 1, ended: false, hasTrace: false };
  private readonly listeners = new Set<() => void>();
  private readonly frameListeners = new Set<(tick: number) => void>();
  private lastPublish = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): PlaybackSnapshot => this.snapshot;

  onFrame(listener: (tick: number) => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  private publish(force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastPublish < 80) return;
    this.lastPublish = now;
    const total = this.model?.total ?? 1;
    this.snapshot = {
      tick: this.tick,
      total,
      dt: this.model?.dt ?? 0.05,
      playing: this.playing,
      speed: this.speed,
      ended: !!this.model && this.tick >= total,
      hasTrace: !!this.model,
    };
    this.listeners.forEach((fn) => fn());
  }

  private emitFrame(): void {
    this.frameListeners.forEach((fn) => fn(this.tick));
  }

  setModel(model: TraceModel | null, autoplay = false): void {
    this.stopLoop();
    this.model = model;
    this.tick = 0;
    this.playing = false;
    this.emitFrame();
    this.publish(true);
    if (model && autoplay) this.play();
  }

  play(): void {
    if (!this.model || this.playing) return;
    if (this.tick >= this.model.total) this.tick = 0;
    this.playing = true;
    this.last = performance.now();
    this.publish(true);
    const step = (now: number) => {
      if (!this.playing || !this.model) return;
      const elapsed = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      this.tick = Math.min(this.model.total, this.tick + (elapsed * this.speed) / this.model.dt);
      this.emitFrame();
      if (this.tick >= this.model.total) {
        this.playing = false;
        this.publish(true);
        return;
      }
      this.publish(false);
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  private stopLoop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.stopLoop();
    this.publish(true);
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(tick: number): void {
    if (!this.model) return;
    this.tick = Math.max(0, Math.min(this.model.total, tick));
    this.emitFrame();
    this.publish(true);
  }

  step(deltaTicks: number): void {
    this.pause();
    this.seek(Math.round(this.tick) + deltaTicks);
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.publish(true);
  }

  /** Redraw listeners without moving the clock (icons finished decoding, canvas resized). */
  refresh(): void {
    this.emitFrame();
  }
}

export function usePlayback(playback: Playback): PlaybackSnapshot {
  return useSyncExternalStore(playback.subscribe, playback.getSnapshot);
}
