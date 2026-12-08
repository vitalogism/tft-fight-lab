import type { BoardPayload, BoardUnit, Star } from "../engine/types";

/**
 * Share links carry the whole fight in the URL hash: `#f=<base64url>` (and `&p=<preset id>`
 * when the fight started from a pro preset, so the VOD verdict can be shown again).
 * The payload is a varint stream, so a typical 9v9 fight is roughly 170 characters.
 */

const VERSION = 1;

export interface SharedFight {
  boardA: BoardPayload;
  boardB: BoardPayload;
  stage: number;
  presetId: string | null;
}

class Writer {
  bytes: number[] = [];
  varint(value: number): void {
    let v = Math.max(0, Math.floor(value));
    while (v >= 0x80) {
      this.bytes.push((v & 0x7f) | 0x80);
      v = Math.floor(v / 128);
    }
    this.bytes.push(v);
  }
  text(value: string): void {
    const encoded = new TextEncoder().encode(value);
    this.varint(encoded.length);
    for (const b of encoded) this.bytes.push(b);
  }
}

class Reader {
  private at = 0;
  constructor(private readonly bytes: Uint8Array) {}
  varint(): number {
    let result = 0;
    let scale = 1;
    for (;;) {
      if (this.at >= this.bytes.length) throw new Error("share link is truncated");
      const b = this.bytes[this.at++];
      result += (b & 0x7f) * scale;
      if (b < 0x80) return result;
      scale *= 128;
    }
  }
  text(): string {
    const length = this.varint();
    if (this.at + length > this.bytes.length) throw new Error("share link is truncated");
    const slice = this.bytes.subarray(this.at, this.at + length);
    this.at += length;
    return new TextDecoder().decode(slice);
  }
}

function writeBoard(w: Writer, board: BoardPayload): void {
  w.varint(board.level ?? 0);
  w.varint(board.units.length);
  for (const unit of board.units) {
    w.varint(unit.champion_id);
    w.varint(unit.slot * 4 + (unit.star - 1));
    w.varint(unit.items.length);
    unit.items.forEach((id) => w.varint(id));
  }
  w.varint(board.augments.length);
  board.augments.forEach((id) => w.varint(id));
  const summons = board.trait_summon_slots ?? [];
  w.varint(summons.length);
  for (const s of summons) {
    w.varint(s.trait_id);
    w.varint(s.slot);
    w.text(s.name);
  }
  const choices = board.choices && Object.keys(board.choices).length > 0 ? JSON.stringify(board.choices) : "";
  w.text(choices);
}

function readBoard(r: Reader): BoardPayload {
  const level = r.varint();
  const units: BoardUnit[] = [];
  const unitCount = r.varint();
  for (let i = 0; i < unitCount; i++) {
    const champion_id = r.varint();
    const packed = r.varint();
    const itemCount = r.varint();
    const items: number[] = [];
    for (let k = 0; k < itemCount; k++) items.push(r.varint());
    units.push({ champion_id, slot: Math.floor(packed / 4), star: ((packed % 4) + 1) as Star, items });
  }
  const augments: number[] = [];
  const augCount = r.varint();
  for (let i = 0; i < augCount; i++) augments.push(r.varint());
  const board: BoardPayload = { units, augments };
  if (level > 0) board.level = level;
  const summonCount = r.varint();
  if (summonCount > 0) {
    board.trait_summon_slots = [];
    for (let i = 0; i < summonCount; i++) {
      const trait_id = r.varint();
      const slot = r.varint();
      board.trait_summon_slots.push({ trait_id, slot, name: r.text() });
    }
  }
  const choices = r.text();
  if (choices) board.choices = JSON.parse(choices) as Record<string, unknown>;
  return board;
}

function toBase64Url(bytes: number[]): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function encodeFight(fight: SharedFight): string {
  const w = new Writer();
  w.varint(VERSION);
  w.varint(fight.stage);
  writeBoard(w, fight.boardA);
  writeBoard(w, fight.boardB);
  const params = new URLSearchParams();
  params.set("f", toBase64Url(w.bytes));
  if (fight.presetId) params.set("p", fight.presetId);
  return params.toString();
}

export function decodeFight(hash: string): SharedFight | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const payload = params.get("f");
  if (!payload) return null;
  const r = new Reader(fromBase64Url(payload));
  const version = r.varint();
  if (version !== VERSION) throw new Error(`share link version ${version} is not supported`);
  const stage = r.varint();
  const boardA = readBoard(r);
  const boardB = readBoard(r);
  return { boardA, boardB, stage, presetId: params.get("p") };
}

export function shareUrl(fight: SharedFight): string {
  const url = new URL(window.location.href);
  url.hash = encodeFight(fight);
  return url.toString();
}
