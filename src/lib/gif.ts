/**
 * Dependency-free GIF89a encoder: adaptive 255-colour palette (median cut over a 15-bit
 * histogram), frame differencing with a transparent index, and variable-width LZW.
 */

const TRANSPARENT = 255;
const BINS = 1 << 15;

function bin(r: number, g: number, b: number): number {
  return ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
}

class ByteSink {
  private buffer = new Uint8Array(1 << 16);
  length = 0;

  private reserve(extra: number): void {
    if (this.length + extra <= this.buffer.length) return;
    let size = this.buffer.length * 2;
    while (size < this.length + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
  }
  byte(value: number): void {
    this.reserve(1);
    this.buffer[this.length++] = value & 0xff;
  }
  u16(value: number): void {
    this.byte(value);
    this.byte(value >> 8);
  }
  bytes(values: ArrayLike<number>): void {
    this.reserve(values.length);
    this.buffer.set(values, this.length);
    this.length += values.length;
  }
  ascii(text: string): void {
    for (let i = 0; i < text.length; i++) this.byte(text.charCodeAt(i));
  }
  finish(): Uint8Array<ArrayBuffer> {
    return this.buffer.slice(0, this.length);
  }
}

interface Box {
  entries: number[];
  population: number;
}

export class Palette {
  /** 256 RGB triples; index 255 is reserved for transparency. */
  readonly rgb = new Uint8Array(256 * 3);
  private readonly lut = new Int16Array(BINS).fill(-1);
  count = 0;

  nearest(r: number, g: number, b: number): number {
    const key = bin(r, g, b);
    const cached = this.lut[key];
    if (cached >= 0) return cached;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < this.count; i++) {
      const dr = this.rgb[i * 3] - r;
      const dg = this.rgb[i * 3 + 1] - g;
      const db = this.rgb[i * 3 + 2] - b;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    this.lut[key] = best;
    return best;
  }

  assign(key: number, index: number): void {
    this.lut[key] = index;
  }
}

export class PaletteBuilder {
  private readonly histogram = new Uint32Array(BINS);

  /** Feed RGBA pixels; `step` samples every n-th pixel. */
  add(rgba: Uint8ClampedArray, step = 1): void {
    const stride = 4 * Math.max(1, step);
    for (let i = 0; i < rgba.length; i += stride) {
      this.histogram[bin(rgba[i], rgba[i + 1], rgba[i + 2])]++;
    }
  }

  build(maxColors = 255): Palette {
    const hist = this.histogram;
    const all: number[] = [];
    let total = 0;
    for (let i = 0; i < BINS; i++) {
      if (hist[i] > 0) {
        all.push(i);
        total += hist[i];
      }
    }
    const channel = (key: number, axis: number) => (key >> (10 - axis * 5)) & 31;
    const boxes: Box[] = [{ entries: all, population: total }];

    while (boxes.length < maxColors) {
      // Split the box with the largest weighted spread along its longest channel.
      let pick = -1;
      let pickAxis = 0;
      let pickScore = 0;
      boxes.forEach((box, index) => {
        if (box.entries.length < 2) return;
        for (let axis = 0; axis < 3; axis++) {
          let lo = 31;
          let hi = 0;
          for (const key of box.entries) {
            const v = channel(key, axis);
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
          const score = (hi - lo) * Math.sqrt(box.population);
          if (score > pickScore) {
            pickScore = score;
            pick = index;
            pickAxis = axis;
          }
        }
      });
      if (pick < 0) break;
      const box = boxes[pick];
      box.entries.sort((a, b) => channel(a, pickAxis) - channel(b, pickAxis));
      let running = 0;
      let cut = 1;
      for (let i = 0; i < box.entries.length; i++) {
        running += hist[box.entries[i]];
        if (running >= box.population / 2) {
          cut = Math.min(Math.max(1, i + 1), box.entries.length - 1);
          break;
        }
      }
      const left = box.entries.slice(0, cut);
      const right = box.entries.slice(cut);
      const leftPop = left.reduce((sum, key) => sum + hist[key], 0);
      boxes[pick] = { entries: left, population: leftPop };
      boxes.push({ entries: right, population: box.population - leftPop });
    }

    const palette = new Palette();
    boxes.forEach((box, index) => {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const key of box.entries) {
        const weight = hist[key];
        r += channel(key, 0) * weight;
        g += channel(key, 1) * weight;
        b += channel(key, 2) * weight;
        palette.assign(key, index);
      }
      const pop = Math.max(1, box.population);
      const expand = (v: number) => {
        const five = Math.round(v / pop);
        return (five << 3) | (five >> 2);
      };
      palette.rgb[index * 3] = expand(r);
      palette.rgb[index * 3 + 1] = expand(g);
      palette.rgb[index * 3 + 2] = expand(b);
    });
    palette.count = boxes.length;
    return palette;
  }
}

/* ------------------------------------------------------------------ LZW */

const HASH_SIZE = 5003;
const MAX_CODES = 4096;

function lzw(indices: Uint8Array, minCodeSize: number, out: ByteSink): void {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  const keys = new Int32Array(HASH_SIZE);
  const codes = new Int32Array(HASH_SIZE);

  const block = new Uint8Array(255);
  let blockLength = 0;
  let accumulator = 0;
  let accumulatorBits = 0;
  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;

  const flushBlock = () => {
    if (blockLength === 0) return;
    out.byte(blockLength);
    out.bytes(block.subarray(0, blockLength));
    blockLength = 0;
  };
  const emit = (code: number) => {
    accumulator |= code << accumulatorBits;
    accumulatorBits += codeSize;
    while (accumulatorBits >= 8) {
      block[blockLength++] = accumulator & 0xff;
      if (blockLength === 255) flushBlock();
      accumulator >>>= 8;
      accumulatorBits -= 8;
    }
  };
  const reset = () => {
    keys.fill(-1);
    codeSize = minCodeSize + 1;
    nextCode = endCode + 1;
  };

  out.byte(minCodeSize);
  reset();
  emit(clearCode);

  if (indices.length > 0) {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const symbol = indices[i];
      const key = (symbol << 12) | prefix;
      let slot = ((symbol << 4) ^ prefix) % HASH_SIZE;
      let found = -1;
      while (keys[slot] !== -1) {
        if (keys[slot] === key) {
          found = codes[slot];
          break;
        }
        slot = slot === 0 ? HASH_SIZE - 1 : slot - 1;
      }
      if (found >= 0) {
        prefix = found;
        continue;
      }
      emit(prefix);
      if (nextCode < MAX_CODES) {
        keys[slot] = key;
        codes[slot] = nextCode++;
        if (nextCode === (1 << codeSize) + 1 && codeSize < 12) codeSize++;
      } else {
        emit(clearCode);
        reset();
      }
      prefix = symbol;
    }
    emit(prefix);
  }
  emit(endCode);
  if (accumulatorBits > 0) {
    block[blockLength++] = accumulator & 0xff;
    if (blockLength === 255) flushBlock();
  }
  flushBlock();
  out.byte(0);
}

/* ------------------------------------------------------------------ writer */

export class GifWriter {
  private readonly out = new ByteSink();
  private previous: Uint8Array | null = null;
  private readonly current: Uint8Array;
  frames = 0;

  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly palette: Palette,
  ) {
    this.current = new Uint8Array(width * height);
    const out = this.out;
    out.ascii("GIF89a");
    out.u16(width);
    out.u16(height);
    out.byte(0xf7); // global colour table, 256 entries
    out.byte(0);
    out.byte(0);
    out.bytes(palette.rgb);
    // NETSCAPE2.0: loop forever
    out.byte(0x21);
    out.byte(0xff);
    out.byte(11);
    out.ascii("NETSCAPE2.0");
    out.byte(3);
    out.byte(1);
    out.u16(0);
    out.byte(0);
  }

  addFrame(rgba: Uint8ClampedArray, delayCs: number): void {
    const { width, height, palette, current } = this;
    for (let i = 0, p = 0; p < current.length; i += 4, p++) {
      current[p] = palette.nearest(rgba[i], rgba[i + 1], rgba[i + 2]);
    }

    let x0 = 0;
    let y0 = 0;
    let x1 = width - 1;
    let y1 = height - 1;
    const previous = this.previous;
    if (previous) {
      x0 = width;
      y0 = height;
      x1 = -1;
      y1 = -1;
      for (let y = 0, p = 0; y < height; y++) {
        for (let x = 0; x < width; x++, p++) {
          if (current[p] !== previous[p]) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
      }
      if (x1 < 0) {
        x0 = y0 = x1 = y1 = 0;
      }
    }

    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const pixels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = (y0 + y) * width + x0;
      for (let x = 0; x < w; x++) {
        const index = current[row + x];
        pixels[y * w + x] = previous && previous[row + x] === index ? TRANSPARENT : index;
      }
    }

    const out = this.out;
    // Graphic control extension: keep the previous frame in place, optional transparency.
    out.byte(0x21);
    out.byte(0xf9);
    out.byte(4);
    out.byte((1 << 2) | (previous ? 1 : 0));
    out.u16(Math.max(2, Math.round(delayCs)));
    out.byte(TRANSPARENT);
    out.byte(0);
    // Image descriptor
    out.byte(0x2c);
    out.u16(x0);
    out.u16(y0);
    out.u16(w);
    out.u16(h);
    out.byte(0);
    lzw(pixels, 8, out);

    if (!this.previous) this.previous = new Uint8Array(current.length);
    this.previous.set(current);
    this.frames++;
  }

  finish(): Blob {
    this.out.byte(0x3b);
    return new Blob([this.out.finish()], { type: "image/gif" });
  }
}
