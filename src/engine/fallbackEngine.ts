/**
 * Preview engine. A small deterministic auto-battler that speaks the same contract as the
 * Rust WASM build, used only when `wasmBridge` cannot be loaded. It reads real Set 19 stats
 * (health, AD, range, mana, items, star scaling, flat trait bonuses) but models none of the
 * champion-specific spell scripts, augments or trait mechanics, so its numbers are an
 * approximation and the UI labels them as such.
 */

import type { GameSchema, SchemaChampion, StatBlock } from "../data/schema";
import { COLS, ROWS, hexDist, mirrorSlot, neighbors, slotDist, slotLabel, slotToArena, type Team } from "../lib/hex";
import type {
  BoardPayload,
  BoardUnit,
  CombatTrace,
  FightRequest,
  OptimizeFightResult,
  SimulateFightResult,
  Star,
  Suggestion,
  SuggestionCategory,
  SuggestionMove,
  TraceEvent,
  TraceFrame,
  UnitStat,
} from "./types";

const DT = 0.05;
const OVERTIME_TICK = 600;
const MAX_TICKS = 900;
const MOVE_TICKS = 7;
const CAST_LOCK_TICKS = 10;
const STAR_HP = [1, 1.8, 3.24];
const STAR_AD = [1, 1.5, 2.25];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mixSeed(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

interface Fighter {
  uid: number;
  team: Team;
  slot: number;
  champ: SchemaChampion;
  star: number;
  items: number[];
  r: number;
  c: number;
  toR: number;
  toC: number;
  moveStart: number;
  hp: number;
  maxHp: number;
  shield: number;
  mana: number;
  maxMana: number;
  ad: number;
  ap: number;
  armor: number;
  mr: number;
  attackTicks: number;
  range: number;
  crit: number;
  critMult: number;
  amp: number;
  durability: number;
  vamp: number;
  manaPerHit: number;
  target: number;
  nextAttack: number;
  busyUntil: number;
  stunUntil: number;
  dmg: number;
  casts: number;
  kills: number;
  alive: boolean;
}

export class FallbackEngine {
  private readonly champs: Map<number, SchemaChampion>;
  private readonly itemStats: Map<number, StatBlock>;
  private readonly itemTraits: Map<number, number | null>;
  private readonly itemNames: Map<number, string>;

  constructor(private readonly schema: GameSchema) {
    this.champs = new Map(schema.champions.map((c) => [c.id, c]));
    this.itemStats = new Map(schema.items.map((i) => [i.id, i.stats]));
    this.itemTraits = new Map(schema.items.map((i) => [i.id, i.grants_trait]));
    this.itemNames = new Map(schema.items.map((i) => [i.id, i.name]));
  }

  validate(board: BoardPayload): string[] {
    const errors: string[] = [];
    const taken = new Set<number>();
    for (const unit of board.units) {
      if (!this.champs.has(unit.champion_id)) errors.push(`Unknown champion id ${unit.champion_id}`);
      if (unit.slot < 0 || unit.slot >= 28) errors.push(`Slot ${unit.slot} is off the board`);
      if (taken.has(unit.slot)) errors.push(`Two units share hex ${slotLabel(unit.slot)}`);
      taken.add(unit.slot);
      if (unit.items.length > 3) errors.push(`${this.champs.get(unit.champion_id)?.name ?? "A unit"} holds more than 3 items`);
    }
    return errors;
  }

  /* ---------------------------------------------------------------- setup */

  private buildTeam(board: BoardPayload, team: Team, startUid: number): Fighter[] {
    // Trait tallies: one per distinct champion, plus emblems.
    const counts = new Map<number, number>();
    const seen = new Set<number>();
    const memberOf = new Map<BoardUnit, Set<number>>();
    for (const unit of board.units) {
      const champ = this.champs.get(unit.champion_id);
      if (!champ) continue;
      const own = new Set(champ.traits);
      for (const id of unit.items) {
        const granted = this.itemTraits.get(id);
        if (granted != null && !own.has(granted)) {
          own.add(granted);
          counts.set(granted, (counts.get(granted) ?? 0) + 1);
        }
      }
      if (!seen.has(champ.id)) {
        seen.add(champ.id);
        for (const id of champ.traits) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      memberOf.set(unit, own);
    }
    const active: Array<{ id: number; team: StatBlock; member: StatBlock }> = [];
    for (const trait of this.schema.traits) {
      const count = counts.get(trait.id) ?? 0;
      const effect = trait.effects.find((e) => count >= e.min_units && count <= e.max_units);
      if (effect) active.push({ id: trait.id, team: effect.team, member: effect.member });
    }

    const out: Fighter[] = [];
    for (const unit of board.units) {
      const champ = this.champs.get(unit.champion_id);
      if (!champ || unit.slot < 0 || unit.slot >= 28) continue;
      const star = Math.max(1, Math.min(3, unit.star));
      const bonus: Record<string, number> = {};
      const add = (block: StatBlock | undefined) => {
        if (!block) return;
        for (const key of Object.keys(block)) {
          const v = block[key];
          if (typeof v === "number") bonus[key] = (bonus[key] ?? 0) + v;
        }
      };
      for (const id of unit.items) add(this.itemStats.get(id));
      const mine = memberOf.get(unit) ?? new Set<number>();
      for (const trait of active) {
        add(trait.team);
        if (mine.has(trait.id)) add(trait.member);
      }
      const s = champ.stats;
      const maxHp = (s.hp * STAR_HP[star - 1] + (bonus.hp ?? 0)) * (1 + (bonus.hp_pct ?? 0));
      const attackSpeed = Math.min(5, s.attack_speed * (1 + (bonus.attack_speed ?? 0)));
      const [r, c] = slotToArena(team, unit.slot);
      out.push({
        uid: startUid + out.length,
        team,
        slot: unit.slot,
        champ,
        star,
        items: unit.items,
        r,
        c,
        toR: -1,
        toC: -1,
        moveStart: 0,
        hp: maxHp,
        maxHp,
        shield: maxHp * (bonus.shield_pct ?? 0),
        mana: Math.min(s.mana, s.initial_mana + (bonus.mana_start ?? 0)),
        maxMana: s.mana,
        ad: s.ad * STAR_AD[star - 1] * (1 + (bonus.ad_pct ?? 0)),
        ap: 100 + (bonus.ap ?? 0),
        armor: s.armor + (bonus.armor ?? 0),
        mr: s.mr + (bonus.mr ?? 0),
        attackTicks: Math.max(2, Math.round(1 / attackSpeed / DT)),
        range: Math.max(1, Math.round(s.range)),
        crit: Math.min(1, s.crit_chance + (bonus.crit_chance ?? 0)),
        critMult: s.crit_multiplier + (bonus.crit_multiplier ?? 0),
        amp: bonus.damage_amp ?? 0,
        durability: Math.min(0.8, bonus.durability ?? 0),
        vamp: bonus.omnivamp ?? 0,
        manaPerHit: 10 + (bonus.mana_regen ?? 0),
        target: -1,
        nextAttack: 0,
        busyUntil: 0,
        stunUntil: 0,
        dmg: 0,
        casts: 0,
        kills: 0,
        alive: true,
      });
    }
    return out;
  }

  /* ---------------------------------------------------------------- one fight */

  private fight(
    boardA: BoardPayload,
    boardB: BoardPayload,
    seed: number,
    stage: number,
    record: boolean,
  ): { winner: number | null; ticks: number; units: Fighter[]; trace: CombatTrace | null } {
    const rand = mulberry32(seed);
    const teamA = this.buildTeam(boardA, 0, 0);
    const teamB = this.buildTeam(boardB, 1, teamA.length);
    const units = [...teamA, ...teamB];
    // Shuffled initiative so neither side always swings first.
    const order = units
      .map((_, i) => ({ i, key: rand() }))
      .sort((a, b) => a.key - b.key)
      .map((o) => o.i);
    // Trial-to-trial variance the simple model otherwise lacks: staggered first swings, a
    // small per-unit form roll, and a random pick among equally near targets.
    const tieBreak = units.map(() => rand());
    for (const u of units) {
      u.nextAttack = Math.floor(rand() * u.attackTicks);
      const form = 0.86 + rand() * 0.28;
      u.ad *= form;
      u.ap = 100 + (u.ap - 100) * form + (form - 1) * 60;
      u.mana = Math.min(u.maxMana, u.mana + rand() * 12);
    }

    const occupied = new Int16Array(ROWS * COLS).fill(-1);
    for (const u of units) occupied[u.r * COLS + u.c] = u.uid;

    const frames: TraceFrame[] = [];
    const events: TraceEvent[] = [];
    let alive = [teamA.length, teamB.length];
    let tick = 0;

    const snapshot = () => {
      if (!record) return;
      frames.push({
        t: tick,
        units: units
          .filter((u) => u.alive)
          .map((u) => {
            const moving = u.toR >= 0;
            let st = "idle";
            if (u.stunUntil > tick) st = "stunned";
            else if (u.busyUntil > tick) st = "casting";
            else if (moving) st = "moving";
            else if (u.target >= 0 && units[u.target].alive && hexDist(u.r, u.c, units[u.target].r, units[u.target].c) <= u.range) st = "attacking";
            return {
              u: u.uid,
              r: u.r,
              c: u.c,
              mr: moving ? u.toR : null,
              mc: moving ? u.toC : null,
              mp: moving ? Math.min(1, (tick - u.moveStart) / MOVE_TICKS) : 0,
              hp: Math.round(u.hp * 10) / 10,
              mhp: Math.round(u.maxHp * 10) / 10,
              sh: Math.round(u.shield * 10) / 10,
              mn: Math.round(u.mana * 10) / 10,
              mmn: u.maxMana,
              tgt: u.target,
              st,
              dmg: Math.round(u.dmg),
              casts: u.casts,
              kills: u.kills,
            };
          }),
      });
    };

    const deal = (src: Fighter, dst: Fighter, raw: number, type: "physical" | "magic" | "true"): number => {
      if (!dst.alive) return 0;
      const resist = type === "physical" ? dst.armor : type === "magic" ? dst.mr : 0;
      const overtime = tick > OVERTIME_TICK ? 1 + (tick - OVERTIME_TICK) * DT * 0.3 : 1;
      // The flat 1.4 stands in for the spell scripts, traits and augments this model leaves out.
      let amount = raw * 1.4 * (100 / (100 + Math.max(0, resist))) * (1 + src.amp) * (1 - dst.durability) * overtime;
      // Later stages hit harder; a light touch so the stage selector is not inert.
      amount *= 1 + Math.max(0, stage - 2) * 0.01;
      const dealt = amount;
      if (dst.shield > 0) {
        const absorbed = Math.min(dst.shield, amount);
        dst.shield -= absorbed;
        amount -= absorbed;
      }
      dst.hp -= amount;
      src.dmg += dealt;
      if (src.vamp > 0) src.hp = Math.min(src.maxHp, src.hp + dealt * src.vamp);
      if (dst.maxMana > 0) dst.mana = Math.min(dst.maxMana, dst.mana + Math.min(20, dealt * 0.03));
      if (dst.hp <= 0) {
        dst.alive = false;
        dst.hp = 0;
        alive[dst.team]--;
        src.kills++;
        occupied[dst.r * COLS + dst.c] = -1;
        if (dst.toR >= 0) occupied[dst.toR * COLS + dst.toC] = -1;
        if (record) events.push({ t: tick, kind: "death", u: dst.uid, killer: src.uid, r: dst.r, c: dst.c });
      }
      return dealt;
    };

    const pickTarget = (u: Fighter): number => {
      let best = -1;
      let bestKey = Infinity;
      for (const other of units) {
        if (!other.alive || other.team === u.team) continue;
        const key = hexDist(u.r, u.c, other.r, other.c) * 1000 + tieBreak[other.uid] * 999;
        if (key < bestKey) {
          bestKey = key;
          best = other.uid;
        }
      }
      return best;
    };

    const stepToward = (u: Fighter, target: Fighter): [number, number] | null => {
      // Breadth-first search through free hexes to any hex within range of the target.
      const start = u.r * COLS + u.c;
      const prev = new Int16Array(ROWS * COLS).fill(-2);
      prev[start] = -1;
      const queue = [start];
      for (let head = 0; head < queue.length; head++) {
        const at = queue[head];
        const r = Math.floor(at / COLS);
        const c = at % COLS;
        if (at !== start && hexDist(r, c, target.r, target.c) <= u.range) {
          let node = at;
          while (prev[node] !== start) node = prev[node];
          return [Math.floor(node / COLS), node % COLS];
        }
        for (const [nr, nc] of neighbors(r, c)) {
          const next = nr * COLS + nc;
          if (prev[next] !== -2 || occupied[next] >= 0) continue;
          prev[next] = at;
          queue.push(next);
        }
      }
      return null;
    };

    const cast = (u: Fighter, target: Fighter) => {
      const ability = u.champ.ability ?? { name: "Ability" };
      const tier = u.star - 1;
      const base = ability.base_damage?.[tier] ?? 0;
      const typeName = (ability.damage_type ?? "Magic").toLowerCase();
      const type = typeName === "physical" ? "physical" : typeName === "true" ? "true" : "magic";
      const adScaled = (ability.ad_scale ?? 0) > 0 && (ability.ap_scale ?? 0) === 0;
      const raw = adScaled ? (base / 100) * u.ad : base * (u.ap / 100);
      const radius = ability.aoe_radius ?? 0;
      const victims = units.filter(
        (o) => o.alive && o.team !== u.team && (o.uid === target.uid || (radius > 0 && hexDist(o.r, o.c, target.r, target.c) <= radius)),
      );
      const wanted = Math.max(1, Math.round(ability.num_targets ?? 1));
      if (radius === 0 && wanted > 1) {
        const extra = units
          .filter((o) => o.alive && o.team !== u.team && o.uid !== target.uid)
          .sort((a, b) => hexDist(u.r, u.c, a.r, a.c) - hexDist(u.r, u.c, b.r, b.c) || a.uid - b.uid);
        victims.push(...extra.slice(0, wanted - 1));
      }
      let total = 0;
      const aoe: Array<[number, number]> = [];
      const stun = Math.round((ability.cc_duration ?? 0) / DT);
      for (const victim of victims) {
        aoe.push([victim.r, victim.c]);
        if (raw > 0) total += deal(u, victim, raw, type);
        if (stun > 0 && victim.alive) {
          victim.stunUntil = Math.max(victim.stunUntil, tick + stun);
          if (record) events.push({ t: tick, kind: "cc", u: u.uid, tgt: victim.uid, cc: "stun", dur: stun });
        }
      }
      const heal = (ability.heal?.[tier] ?? 0) * (u.ap / 100);
      const shield = (ability.shield?.[tier] ?? 0) * (u.ap / 100);
      if (heal > 0) u.hp = Math.min(u.maxHp, u.hp + heal);
      if (shield > 0) u.shield += shield;
      u.mana = 0;
      u.casts++;
      u.busyUntil = tick + CAST_LOCK_TICKS;
      if (record) {
        events.push({
          t: tick,
          kind: "cast",
          u: u.uid,
          spell: ability.name || "Ability",
          targets: victims.map((v) => v.uid),
          aoe,
          dmg: Math.round(total),
          heal: Math.round(heal),
          shield: Math.round(shield),
        });
      }
    };

    snapshot();
    while (alive[0] > 0 && alive[1] > 0 && tick < MAX_TICKS) {
      for (const index of order) {
        const u = units[index];
        if (!u.alive || alive[0] === 0 || alive[1] === 0) continue;
        if (u.toR >= 0 && tick - u.moveStart >= MOVE_TICKS) {
          occupied[u.r * COLS + u.c] = -1;
          u.r = u.toR;
          u.c = u.toC;
          u.toR = u.toC = -1;
          if (record) events.push({ t: tick, kind: "move_end", u: u.uid, r: u.r, c: u.c });
        }
        if (u.stunUntil > tick || u.busyUntil > tick || u.toR >= 0) continue;
        if (u.target < 0 || !units[u.target].alive) {
          const next = pickTarget(u);
          if (next !== u.target) {
            u.target = next;
            if (record && next >= 0) events.push({ t: tick, kind: "target", u: u.uid, tgt: next, reason: "nearest" });
          }
        }
        if (u.target < 0) continue;
        const target = units[u.target];
        const inRange = hexDist(u.r, u.c, target.r, target.c) <= u.range;
        if (inRange && u.maxMana > 0 && u.mana >= u.maxMana) {
          cast(u, target);
          continue;
        }
        if (inRange) {
          if (tick >= u.nextAttack) {
            const crit = rand() < u.crit;
            const dealt = deal(u, target, u.ad * (crit ? u.critMult : 1), "physical");
            u.nextAttack = tick + u.attackTicks;
            if (u.maxMana > 0) u.mana = Math.min(u.maxMana, u.mana + u.manaPerHit);
            if (record) {
              events.push({ t: tick, kind: "attack", u: u.uid, tgt: target.uid, dmg: Math.round(dealt), dtype: "physical", crit, ranged: u.range > 1 });
            }
          }
          continue;
        }
        const step = stepToward(u, target);
        if (step) {
          u.toR = step[0];
          u.toC = step[1];
          u.moveStart = tick;
          occupied[step[0] * COLS + step[1]] = u.uid;
          if (record) events.push({ t: tick, kind: "move_start", u: u.uid, from: [u.r, u.c], to: [step[0], step[1]], dur: MOVE_TICKS });
        } else {
          // Boxed in: look for someone reachable instead of idling forever.
          const next = pickTarget(u);
          if (next !== u.target) u.target = next;
        }
      }
      tick++;
      snapshot();
    }

    let winner: number | null = null;
    if (alive[0] > 0 && alive[1] === 0) winner = 0;
    else if (alive[1] > 0 && alive[0] === 0) winner = 1;

    const trace: CombatTrace | null = record
      ? {
          version: 1,
          dt: DT,
          rows: ROWS,
          cols: COLS,
          stagger: "even_r",
          overtime_tick: OVERTIME_TICK,
          max_ticks: MAX_TICKS,
          stage,
          seed,
          winner_team: winner,
          total_ticks: tick,
          surviving_a: alive[0],
          surviving_b: alive[1],
          units: units.map((u) => ({
            uid: u.uid,
            team: u.team,
            slot: u.slot,
            champion_id: u.champ.id,
            api_name: u.champ.api_name,
            name: u.champ.name,
            cost: u.champ.cost,
            star: u.star,
            role: u.champ.role,
            range: u.range,
            is_summon: false,
            items: u.items.map((id) => ({ id, name: this.itemNames.get(id) ?? `Item ${id}`, api_name: "" })),
            max_hp: Math.round(u.maxHp),
            max_mana: u.maxMana,
            start_row: slotToArena(u.team, u.slot)[0],
            start_col: slotToArena(u.team, u.slot)[1],
            spawn_tick: 0,
          })),
          frames,
          events,
        }
      : null;
    return { winner, ticks: tick, units, trace };
  }

  /* ---------------------------------------------------------------- contract */

  private winRate(boardA: BoardPayload, boardB: BoardPayload, trials: number, seed: number, stage: number): number {
    let score = 0;
    for (let i = 0; i < trials; i++) {
      const { winner } = this.fight(boardA, boardB, mixSeed(seed, i), stage, false);
      score += winner === 0 ? 1 : winner === null ? 0.5 : 0;
    }
    return trials > 0 ? score / trials : 0.5;
  }

  simulate(req: FightRequest): SimulateFightResult {
    const trials = Math.max(1, req.trials);
    let winsA = 0;
    let winsB = 0;
    let ties = 0;
    let survA = 0;
    let survB = 0;
    let ticks = 0;
    let trace: CombatTrace | null = null;
    const stats = new Map<string, UnitStat>();
    for (let i = 0; i < trials; i++) {
      const result = this.fight(req.boardA, req.boardB, mixSeed(req.seed, i), req.stage, i === 0);
      if (i === 0) trace = result.trace;
      if (result.winner === 0) winsA++;
      else if (result.winner === 1) winsB++;
      else ties++;
      ticks += result.ticks;
      for (const u of result.units) {
        if (u.alive) {
          if (u.team === 0) survA++;
          else survB++;
        }
        const key = `${u.team}:${u.slot}`;
        let stat = stats.get(key);
        if (!stat) {
          stat = { team: u.team, slot: u.slot, champion_id: u.champ.id, star: u.star, mean_damage: 0, mean_casts: 0, survival_rate: 0 };
          stats.set(key, stat);
        }
        stat.mean_damage += u.dmg / trials;
        stat.mean_casts += u.casts / trials;
        stat.survival_rate += (u.alive ? 1 : 0) / trials;
      }
    }
    return {
      win_rate_a: (winsA + ties * 0.5) / trials,
      wins_a: winsA,
      wins_b: winsB,
      ties,
      trials,
      mean_surv_a: survA / trials,
      mean_surv_b: survB / trials,
      mean_duration_sec: (ticks / trials) * DT,
      unit_stats: [...stats.values()],
      trace: trace as CombatTrace,
    };
  }

  optimize(req: FightRequest): OptimizeFightResult {
    const started = performance.now();
    const base = req.boardA;
    const enemy = req.boardB;
    const screenTrials = Math.max(6, Math.min(12, Math.round(req.trials / 8)));
    const finalTrials = Math.max(16, Math.min(48, req.trials));
    const baseScreen = this.winRate(base, enemy, screenTrials, req.seed, req.stage);
    const baseFinal = this.winRate(base, enemy, finalTrials, req.seed, req.stage);

    interface Candidate {
      id: string;
      category: SuggestionCategory;
      title: string;
      reason: string;
      moves: SuggestionMove[];
      board: BoardPayload;
    }
    const candidates: Candidate[] = [];
    const nameOf = (u: BoardUnit) => this.champs.get(u.champion_id)?.name ?? `#${u.champion_id}`;
    const clone = (units: BoardUnit[]): BoardPayload => ({ ...base, units: units.map((u) => ({ ...u, items: [...u.items] })) });
    const enemySlots = enemy.units.map((u) => slotToArena(1, u.slot));
    const threat = (slot: number): number => {
      const [r, c] = slotToArena(0, slot);
      return enemySlots.reduce((best, [er, ec]) => Math.min(best, hexDist(r, c, er, ec)), 99);
    };
    const hexes = (n: number) => `${n} hex${n === 1 ? "" : "es"}`;
    const moveOf = (u: BoardUnit, to: number): SuggestionMove => ({
      kind: "move",
      champion_id: u.champion_id,
      name: nameOf(u),
      from_slot: u.slot,
      to_slot: to,
      item_id: null,
    });
    const bySlot = new Map(base.units.map((u) => [u.slot, u]));

    // Positioning: mirror, pairwise swaps, and a few open hexes per unit.
    if (base.units.some((u) => mirrorSlot(u.slot) !== u.slot)) {
      candidates.push({
        id: "pos-mirror",
        category: "positioning",
        title: "Mirror board left ↔ right",
        reason: "Flips every unit across the centre column so your line-up meets theirs on the other flank.",
        moves: base.units.filter((u) => mirrorSlot(u.slot) !== u.slot).map((u) => moveOf(u, mirrorSlot(u.slot))),
        board: clone(base.units.map((u) => ({ ...u, slot: mirrorSlot(u.slot) }))),
      });
    }
    for (let i = 0; i < base.units.length; i++) {
      for (let k = i + 1; k < base.units.length; k++) {
        const a = base.units[i];
        const b = base.units[k];
        if (a.champion_id === b.champion_id && a.star === b.star && a.items.join() === b.items.join()) continue;
        candidates.push({
          id: `pos-swap-${a.slot}-${b.slot}`,
          category: "positioning",
          title: `Swap ${nameOf(a)} ${slotLabel(a.slot)} ↔ ${nameOf(b)} ${slotLabel(b.slot)}`,
          reason:
            threat(a.slot) === threat(b.slot)
              ? `${nameOf(a)} and ${nameOf(b)} trade hexes at the same distance from the enemy line, which changes who gets targeted first.`
              : `${nameOf(a)} ends up ${hexes(threat(b.slot))} from the nearest enemy (was ${threat(a.slot)}); ${nameOf(b)} ends up ${hexes(threat(a.slot))} away (was ${threat(b.slot)}).`,
          moves: [moveOf(a, b.slot), moveOf(b, a.slot)],
          board: clone(base.units.map((u) => (u === a ? { ...u, slot: b.slot } : u === b ? { ...u, slot: a.slot } : u))),
        });
      }
    }
    for (const unit of base.units) {
      const row = Math.floor(unit.slot / COLS);
      const targets = new Set<number>();
      for (let col = 0; col < COLS; col++) {
        const slot = row * COLS + col;
        if (!bySlot.has(slot)) {
          targets.add(slot);
          break;
        }
      }
      for (let col = COLS - 1; col >= 0; col--) {
        const slot = row * COLS + col;
        if (!bySlot.has(slot)) {
          targets.add(slot);
          break;
        }
      }
      for (const delta of [-COLS, COLS]) {
        const slot = unit.slot + delta;
        if (slot >= 0 && slot < 28 && !bySlot.has(slot)) targets.add(slot);
      }
      for (const to of targets) {
        if (slotDist(unit.slot, to) === 0) continue;
        candidates.push({
          id: `pos-move-${unit.slot}-${to}`,
          category: "positioning",
          title: `Move ${nameOf(unit)} ${slotLabel(unit.slot)} → ${slotLabel(to)}`,
          reason: `Nearest enemy goes from ${hexes(threat(unit.slot))} to ${hexes(threat(to))} away.`,
          moves: [moveOf(unit, to)],
          board: clone(base.units.map((u) => (u === unit ? { ...u, slot: to } : u))),
        });
      }
    }

    // Items: hand each held item to the three most valuable units with a free slot.
    const receivers = [...base.units]
      .filter((u) => u.items.length < 3)
      .sort((a, b) => (this.champs.get(b.champion_id)?.cost ?? 0) * b.star - (this.champs.get(a.champion_id)?.cost ?? 0) * a.star);
    for (const holder of base.units) {
      holder.items.forEach((itemId, index) => {
        for (const receiver of receivers.filter((u) => u !== holder).slice(0, 3)) {
          const itemName = this.itemNames.get(itemId) ?? `item ${itemId}`;
          candidates.push({
            id: `item-${holder.slot}-${index}-${receiver.slot}`,
            category: "items",
            title: `Give ${itemName} to ${nameOf(receiver)}`,
            reason: `Moves it off ${nameOf(holder)} (${slotLabel(holder.slot)}) onto ${nameOf(receiver)} (${slotLabel(receiver.slot)}).`,
            moves: [{ kind: "item", champion_id: receiver.champion_id, name: nameOf(receiver), from_slot: holder.slot, to_slot: receiver.slot, item_id: itemId }],
            board: clone(
              base.units.map((u) =>
                u === holder
                  ? { ...u, items: u.items.filter((_, i) => i !== index) }
                  : u === receiver
                    ? { ...u, items: [...u.items, itemId] }
                    : u,
              ),
            ),
          });
        }
      });
    }

    // Upgrades: one star on each unit that is not yet 3-star.
    for (const unit of base.units) {
      if (unit.star >= 3) continue;
      const next = (unit.star + 1) as Star;
      candidates.push({
        id: `star-${unit.slot}`,
        category: "upgrade",
        title: `Upgrade ${nameOf(unit)} to ${next}★`,
        reason: `${nameOf(unit)} at ${slotLabel(unit.slot)} gains a star: roughly 1.8× health and 1.5× attack damage.`,
        moves: [{ kind: "star", champion_id: unit.champion_id, name: nameOf(unit), from_slot: unit.slot, to_slot: unit.slot, item_id: null }],
        board: clone(base.units.map((u) => (u === unit ? { ...u, star: next } : u))),
      });
    }

    // Screen everything cheaply, then confirm the best few of each category at full trials.
    const screened = candidates
      .map((candidate) => ({ candidate, delta: this.winRate(candidate.board, enemy, screenTrials, req.seed, req.stage) - baseScreen }))
      .filter((entry) => entry.delta > 0);
    const suggestions: Suggestion[] = [];
    for (const category of ["positioning", "items", "upgrade"] as const) {
      const shortlist = screened
        .filter((entry) => entry.candidate.category === category)
        .sort((a, b) => b.delta - a.delta)
        .slice(0, 6);
      for (const { candidate } of shortlist) {
        const rate = this.winRate(candidate.board, enemy, finalTrials, req.seed, req.stage);
        if (rate - baseFinal < 0.03) continue;
        suggestions.push({
          id: candidate.id,
          category,
          title: candidate.title,
          reason: candidate.reason,
          new_win_rate: rate,
          delta_win_rate: rate - baseFinal,
          moves: candidate.moves,
          board_a: candidate.board,
        });
      }
    }
    suggestions.sort((a, b) => b.delta_win_rate - a.delta_win_rate);
    const perCategory = new Map<string, number>();
    const kept = suggestions.filter((s) => {
      const n = perCategory.get(s.category) ?? 0;
      perCategory.set(s.category, n + 1);
      return n < 4;
    });

    return {
      base_win_rate: baseFinal,
      best_win_rate: kept.reduce((best, s) => Math.max(best, s.new_win_rate), baseFinal),
      candidates_tested: candidates.length,
      elapsed_ms: Math.round(performance.now() - started),
      suggestions: kept,
    };
  }
}
