import { NASHMAX } from "../brand";
import type { ProPreset, TemplateBank } from "../engine/types";

export interface ChampionStats {
  hp: number;
  ad: number;
  armor: number;
  mr: number;
  attack_speed: number;
  mana: number;
  initial_mana: number;
  range: number;
  crit_chance: number;
  crit_multiplier: number;
}

export interface ChampionAbility {
  name: string;
  damage_type?: string;
  base_damage?: number[];
  heal?: number[];
  shield?: number[];
  cc_duration?: number;
  aoe_radius?: number;
  ad_scale?: number;
  ap_scale?: number;
  num_targets?: number;
}

export interface SchemaChampion {
  id: number;
  api_name: string;
  name: string;
  cost: number;
  role: string;
  traits: number[];
  stats: ChampionStats;
  ability: ChampionAbility;
}

export type StatBlock = Partial<Record<string, number | boolean>>;

export interface SchemaTrait {
  id: number;
  api_name: string;
  name: string;
  unique: boolean;
  breakpoints: number[];
  effects: Array<{ min_units: number; max_units: number; team: StatBlock; member: StatBlock }>;
}

export interface SchemaItem {
  id: number;
  api_name: string;
  name: string;
  kind: string;
  is_component: boolean;
  grants_trait: number | null;
  stats: StatBlock;
}

export interface SchemaAugment {
  id: number;
  api_name: string;
  name: string;
  tier: number;
  desc?: string;
}

export interface GameSchema {
  metadata: { patch?: string; set_number?: number; mode?: string };
  traits: SchemaTrait[];
  champions: SchemaChampion[];
  items: SchemaItem[];
  augments: SchemaAugment[];
}

export interface GameData {
  schema: GameSchema;
  schemaText: string;
  champions: Map<number, SchemaChampion>;
  items: Map<number, SchemaItem>;
  traits: Map<number, SchemaTrait>;
  augments: Map<number, SchemaAugment>;
  /** Champions in palette order: cost, then name. */
  roster: SchemaChampion[];
  /** Items a unit can actually hold in combat. */
  equippable: SchemaItem[];
  presets: ProPreset[];
  presetsError: string | null;
  bank: TemplateBank | null;
  bankError: string | null;
  champIcon: (id: number) => string | null;
  itemIcon: (id: number) => string | null;
}

export const PATCH_LABEL = "19.1c";

const BASE = import.meta.env.BASE_URL;

export function assetUrl(path: string): string {
  return `${BASE}${path.replace(/^\.?\//, "")}`;
}

const HELD_KINDS = new Set(["completed", "radiant", "artifact", "emblem", "support", "component", "tactician"]);

async function fetchText(path: string): Promise<string> {
  const response = await fetch(assetUrl(path), { cache: "no-cache" });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  const text = await response.text();
  // Static hosts and dev servers often answer a missing file with their HTML shell.
  if (/^\s*<(!doctype|html)/i.test(text)) throw new Error(`${path} is not published with this build`);
  return text;
}

async function fetchOptional<T>(path: string): Promise<{ value: T | null; error: string | null }> {
  try {
    const text = await fetchText(path);
    try {
      return { value: JSON.parse(text) as T, error: null };
    } catch {
      return { value: null, error: `${path} is not valid JSON` };
    }
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : String(error) };
  }
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

function decodeRgbBase64(b64: string): number[] {
  const bin = atob(b64);
  const out = new Array<number>(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) / 255;
  return out;
}

interface RawMapTemplateBank {
  champion_size?: number;
  item_size?: number;
  size?: number;
  champions?: Record<string, { icon?: string; rgb?: string; vec?: number[] }> | TemplateBank["champions"];
  items?: Record<string, { icon?: string; rgb?: string; vec?: number[] }> | TemplateBank["items"];
}

function normalizeTemplateBank(
  raw: RawMapTemplateBank | null,
  champions: Map<number, SchemaChampion>,
  items: Map<number, SchemaItem>,
): TemplateBank | null {
  if (!raw) return null;
  if (Array.isArray(raw.champions) && Array.isArray(raw.items)) {
    return {
      size: raw.size ?? raw.champion_size ?? 16,
      itemSize: raw.item_size ?? raw.size ?? 16,
      champions: raw.champions,
      items: raw.items,
    };
  }
  const size = raw.champion_size ?? raw.size ?? 16;
  const itemSize = raw.item_size ?? size;
  const champList: TemplateBank["champions"] = [];
  if (raw.champions && !Array.isArray(raw.champions)) {
    for (const [key, entry] of Object.entries(raw.champions)) {
      const id = Number(key);
      const champ = champions.get(id);
      if (!champ || !entry) continue;
      const vec = Array.isArray(entry.vec) ? entry.vec : typeof entry.rgb === "string" ? decodeRgbBase64(entry.rgb) : [];
      champList.push({
        id,
        api_name: champ.api_name,
        name: champ.name,
        cost: champ.cost,
        icon: entry.icon ?? "",
        vec,
      });
    }
  }
  const itemList: TemplateBank["items"] = [];
  if (raw.items && !Array.isArray(raw.items)) {
    for (const [key, entry] of Object.entries(raw.items)) {
      const id = Number(key);
      const item = items.get(id);
      if (!item || !entry) continue;
      const vec = Array.isArray(entry.vec) ? entry.vec : typeof entry.rgb === "string" ? decodeRgbBase64(entry.rgb) : [];
      itemList.push({
        id,
        api_name: item.api_name,
        name: item.name,
        icon: entry.icon ?? "",
        vec,
      });
    }
  }
  return { size, itemSize, champions: champList, items: itemList };
}

export async function loadGameData(): Promise<GameData> {
  const [schemaText, presets, rawBank] = await Promise.all([
    fetchText("data/set19_schema.json"),
    fetchOptional<ProPreset[] | { presets: ProPreset[] }>("data/pro_presets.json"),
    fetchOptional<RawMapTemplateBank>("data/template_bank.json"),
  ]);

  const schema = JSON.parse(schemaText) as GameSchema;
  if (!Array.isArray(schema.champions) || !Array.isArray(schema.items) || !Array.isArray(schema.traits)) {
    throw new Error("set19_schema.json is missing champions, items or traits");
  }

  const champions = new Map(schema.champions.map((c) => [c.id, c]));
  const items = new Map(schema.items.map((i) => [i.id, i]));
  const traits = new Map(schema.traits.map((t) => [t.id, t]));
  const augments = new Map((schema.augments ?? []).map((a) => [a.id, a]));
  const bank = normalizeTemplateBank(rawBank.value, champions, items);

  const champIcons = new Map<number, string>();
  const itemIcons = new Map<number, string>();
  if (bank) {
    for (const entry of bank.champions ?? []) if (entry.icon) champIcons.set(entry.id, assetUrl(entry.icon));
    for (const entry of bank.items ?? []) if (entry.icon) itemIcons.set(entry.id, assetUrl(entry.icon));
  }

  const presetList = Array.isArray(presets.value) ? presets.value : (presets.value?.presets ?? []);

  return {
    schema,
    schemaText,
    champions,
    items,
    traits,
    augments,
    roster: [...schema.champions].sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name)),
    equippable: schema.items.filter((i) => HELD_KINDS.has(i.kind)),
    presets: presetList.filter((p) => p && p.board_a && p.board_b),
    presetsError: presets.error,
    bank,
    bankError: rawBank.error,
    champIcon: (id) => {
      // NashMax shows no game art: tokens and lists fall back to monograms.
      if (NASHMAX) return null;
      const known = champIcons.get(id);
      if (known) return known;
      const champ = champions.get(id);
      return champ ? assetUrl(`icons/champs/${pad(id, 2)}_${champ.api_name}.webp`) : null;
    },
    itemIcon: (id) => {
      if (NASHMAX) return null;
      const known = itemIcons.get(id);
      if (known) return known;
      const item = items.get(id);
      return item ? assetUrl(`icons/items/${pad(id, 3)}_${item.api_name}.webp`) : null;
    },
  };
}

/** Cost-tier ink used for portrait rings and palette tags. */
export function costVar(cost: number): string {
  return `var(--cost-${cost >= 7 ? 7 : Math.max(1, Math.min(5, cost))})`;
}

export function monogram(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2);
  return (words[0][0] + words[1][0]).toUpperCase();
}
