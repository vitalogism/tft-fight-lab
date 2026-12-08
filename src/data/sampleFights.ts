import type { BoardPayload, BoardUnit, Star } from "../engine/types";
import type { GameData } from "./schema";

/**
 * Studio samples: hand-built boards (not pro VOD fights) so the lab is never empty, even
 * before `pro_presets.json` is available. Units are named by API name and resolved against
 * the loaded schema, so they survive id changes.
 */

type UnitSpec = [champion: string, hex: string, star: Star, items?: string[]];

interface SampleSpec {
  id: string;
  title: string;
  stage: number;
  note: string;
  a: UnitSpec[];
  b: UnitSpec[];
}

export interface SampleFight {
  id: string;
  title: string;
  stage: number;
  note: string;
  boardA: BoardPayload;
  boardB: BoardPayload;
}

const SPECS: SampleSpec[] = [
  {
    id: "sample-dive",
    title: "Carry in the corner, divers on the flank",
    stage: 5,
    note: "A boxed-in Vayne against a dive line. Try mirroring.",
    a: [
      ["DA_Leona19", "A3", 2, ["DA_GargoyleStoneplate"]],
      ["DA_Garen19", "A4", 1],
      ["DA_Thresh19", "A5", 2],
      ["DA_Zac19", "B2", 1],
      ["DA_Vayne19", "D7", 2, ["DA_GuinsoosRageblade", "DA_InfinityEdge"]],
      ["DA_Jhin19", "D6", 2, ["DA_Deathblade"]],
      ["DA_Yuumi19", "D5", 1],
      ["DA_Kayle19", "D1", 2, ["DA_NashorsTooth"]],
    ],
    b: [
      ["DA_Wukong19", "A4", 2, ["DA_SunfireCape", "DA_SteadfastHeart"]],
      ["DA_Yorick19", "A3", 2],
      ["DA_Shyvana19", "A5", 2, ["DA_Bloodthirster"]],
      ["DA_Yone19", "B1", 2, ["DA_TitansResolve", "DA_SteraksGage"]],
      ["DA_Locke19", "B2", 2, ["DA_EdgeOfNight", "DA_InfinityEdge"]],
      ["DA_Xayah19", "D1", 2, ["DA_GuinsoosRageblade", "DA_GiantSlayer"]],
      ["DA_19_Ahri", "D4", 2, ["DA_JeweledGauntlet", "DA_RabadonsDeathcap"]],
      ["DA_Janna19", "D6", 1],
    ],
  },
  {
    id: "sample-early",
    title: "Stage 3 skirmish, five a side",
    stage: 3,
    note: "Small boards: one upgrade or one item moves the needle.",
    a: [
      ["DA_Annie19", "A3", 2, ["DA_BrambleVest"]],
      ["DA_Sett19", "A4", 2],
      ["DA_Briar19", "A5", 1],
      ["DA_Lux19", "D3", 2, ["DA_BlueBuff"]],
      ["DA_Yunara19", "D5", 2, ["DA_GuinsoosRageblade"]],
    ],
    b: [
      ["DA_Nasus19", "A4", 2, ["DA_DragonsClaw"]],
      ["DA_Renekton19", "A3", 2],
      ["DA_Katarina19", "A5", 1],
      ["DA_Samira19", "D2", 1, ["DA_Deathblade"]],
      ["DA_RenataGlasc19", "D4", 1],
    ],
  },
  {
    id: "sample-capped",
    title: "Capped boards, legendary carries",
    stage: 6,
    note: "Nine a side at level 9: positioning decides it.",
    a: [
      ["DA_Rell19", "A4", 2, ["DA_GargoyleStoneplate", "DA_DragonsClaw", "DA_WarmogsArmor"]],
      ["DA_DrMundo19", "A3", 2, ["DA_SpiritVisage"]],
      ["DA_Leona19", "A5", 2],
      ["DA_Vi19", "A2", 1],
      ["DA_Mel19", "C4", 2],
      ["DA_Zeri19", "D7", 2, ["DA_GuinsoosRageblade", "DA_GiantSlayer", "DA_Quicksilver"]],
      ["DA_MissFortune19", "D5", 2, ["DA_JeweledGauntlet", "DA_SpearOfShojin"]],
      ["DA_Janna19", "D3", 1],
      ["DA_Kayle19", "D1", 2, ["DA_NashorsTooth"]],
    ],
    b: [
      ["DA_Nunu19", "A4", 2, ["DA_SunfireCape", "DA_BrambleVest", "DA_WarmogsArmor"]],
      ["DA_Wukong19", "A3", 2, ["DA_SteadfastHeart"]],
      ["DA_Mordekaiser19", "A5", 2, ["DA_Bloodthirster", "DA_TitansResolve"]],
      ["DA_Pyke19", "B6", 2, ["DA_EdgeOfNight", "DA_InfinityEdge"]],
      ["DA_Yasuo19", "B2", 2],
      ["DA_TwistedFate19", "D1", 2, ["DA_GuinsoosRageblade", "DA_RedBuff", "DA_LastWhisper"]],
      ["DA_Nidalee19", "D4", 2, ["DA_RabadonsDeathcap", "DA_ArchangelsStaff"]],
      ["DA_Aphelios19", "D7", 1, ["DA_Deathblade"]],
      ["DA_Taliyah19", "D3", 1],
    ],
  },
];

function hexToSlot(hex: string): number {
  return "ABCD".indexOf(hex[0]) * 7 + (Number(hex.slice(1)) - 1);
}

export function buildSampleFights(data: GameData): SampleFight[] {
  const champByApi = new Map(data.schema.champions.map((c) => [c.api_name, c.id]));
  const itemByApi = new Map(data.schema.items.map((i) => [i.api_name, i.id]));
  const board = (specs: UnitSpec[], level: number): BoardPayload => {
    const units: BoardUnit[] = [];
    for (const [champion, hex, star, items] of specs) {
      const id = champByApi.get(champion);
      if (id === undefined) continue;
      units.push({
        champion_id: id,
        slot: hexToSlot(hex),
        star,
        items: (items ?? []).map((api) => itemByApi.get(api)).filter((v): v is number => v !== undefined),
      });
    }
    return { units, augments: [], level };
  };
  return SPECS.map((spec) => ({
    id: spec.id,
    title: spec.title,
    stage: spec.stage,
    note: spec.note,
    boardA: board(spec.a, Math.min(10, Math.max(3, spec.a.length))),
    boardB: board(spec.b, Math.min(10, Math.max(3, spec.b.length))),
  })).filter((fight) => fight.boardA.units.length > 0 && fight.boardB.units.length > 0);
}
