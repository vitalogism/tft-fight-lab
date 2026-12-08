/** Decoded portraits for canvas drawing. A missing icon simply stays null (monogram fallback). */
export class IconCache {
  private readonly entries = new Map<string, HTMLImageElement | null>();
  private readonly waiting = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();

  get(url: string | null): HTMLImageElement | null {
    if (!url) return null;
    if (this.entries.has(url)) return this.entries.get(url) ?? null;
    void this.load(url);
    return null;
  }

  load(url: string): Promise<void> {
    const pending = this.waiting.get(url);
    if (pending) return pending;
    const promise = new Promise<void>((resolve) => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => {
        this.entries.set(url, image);
        this.listeners.forEach((fn) => fn());
        resolve();
      };
      image.onerror = () => {
        this.entries.set(url, null);
        resolve();
      };
      image.src = url;
    });
    this.waiting.set(url, promise);
    return promise;
  }

  /** Resolve once every url has either decoded or failed. */
  async preload(urls: Array<string | null>): Promise<void> {
    await Promise.all(urls.filter((u): u is string => !!u).map((u) => this.load(u)));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const sharedIcons = new IconCache();
