import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import units from "../src/data/units.json";
import buildings from "../src/data/buildings.json";

const FACTIONS = ["dogs", "cats"] as const;
const ROLES = ["builder", "defender", "ranged", "scout", "healer", "trickster"] as const;
const BUILDING_KINDS = ["townhall", "house", "school", "workshop", "tower"] as const;

type RawUnit = (typeof units)[number];
type RawBuilding = (typeof buildings)[number];

function isNonNegativeInt(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isPositiveNumber(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

describe("src/data/units.json", () => {
  it("содержит ровно 12 юнитов", () => {
    expect(units).toHaveLength(12);
  });

  it("у всех юнитов уникальные id", () => {
    const ids = units.map((u) => u.id);
    expect(new Set(ids).size).toBe(units.length);
  });

  it("каждый юнит имеет валидные faction и role", () => {
    for (const unit of units as RawUnit[]) {
      expect(FACTIONS).toContain(unit.faction);
      expect(ROLES).toContain(unit.role);
    }
  });

  it("ровно 6 ролей на фракцию (2 фракции x 6 ролей)", () => {
    for (const faction of FACTIONS) {
      const roles = units.filter((u) => u.faction === faction).map((u) => u.role);
      expect(roles.sort()).toEqual([...ROLES].sort());
    }
  });

  it("id юнитов согласованы с фракцией", () => {
    for (const unit of units as RawUnit[]) {
      expect(unit.id.startsWith(`${unit.faction === "dogs" ? "dog" : "cat"}_`)).toBe(true);
    }
  });

  it("численные параметры юнитов валидны", () => {
    for (const unit of units as RawUnit[]) {
      expect(isPositiveNumber(unit.maxHp)).toBe(true);
      expect(isPositiveNumber(unit.speed)).toBe(true);
      expect(isNonNegativeInt(unit.attack)).toBe(true);
      expect(isNonNegativeInt(unit.attackRange)).toBe(true);
      expect(isNonNegativeInt(unit.armor)).toBe(true);
      expect(isNonNegativeInt(unit.carryCapacity)).toBe(true);
      expect(typeof unit.gatherRate).toBe("number");
      expect(unit.gatherRate).toBeGreaterThanOrEqual(0);
      expect(typeof unit.healPower).toBe("number");
      expect(unit.healPower).toBeGreaterThanOrEqual(0);
      expect(isNonNegativeInt(unit.cost.cookies)).toBe(true);
      expect(isNonNegativeInt(unit.cost.materials)).toBe(true);
      expect(isNonNegativeInt(unit.supply)).toBe(true);
      expect(isPositiveNumber(unit.buildTimeTicks)).toBe(true);
      expect(unit.name.length).toBeGreaterThan(0);
      expect(unit.description.length).toBeGreaterThan(0);
    }
  });
});

describe("src/data/buildings.json", () => {
  it("содержит ровно 10 зданий", () => {
    expect(buildings).toHaveLength(10);
  });

  it("у всех зданий уникальные id", () => {
    const ids = buildings.map((b) => b.id);
    expect(new Set(ids).size).toBe(buildings.length);
  });

  it("каждый вид здания есть в обеих фракциях (5 видов x 2 фракции)", () => {
    for (const faction of FACTIONS) {
      const kinds = buildings.filter((b) => b.faction === faction).map((b) => b.kind);
      expect(kinds.sort()).toEqual([...BUILDING_KINDS].sort());
    }
  });

  it("id зданий согласованы с фракцией", () => {
    for (const building of buildings as RawBuilding[]) {
      const prefix = building.faction === "dogs" ? "dog" : "cat";
      expect(building.id.startsWith(`${prefix}_`)).toBe(true);
    }
  });

  it("численные параметры зданий валидны", () => {
    for (const building of buildings as RawBuilding[]) {
      expect(isPositiveNumber(building.maxHp)).toBe(true);
      expect(isPositiveNumber(building.size.x)).toBe(true);
      expect(isPositiveNumber(building.size.y)).toBe(true);
      expect(isNonNegativeInt(building.cost.cookies)).toBe(true);
      expect(isNonNegativeInt(building.cost.materials)).toBe(true);
      expect(isNonNegativeInt(building.supplyProvided)).toBe(true);
      expect(isPositiveNumber(building.buildTimeTicks)).toBe(true);
      expect(typeof building.isResourceDropOff).toBe("boolean");
      expect(isNonNegativeInt(building.attack)).toBe(true);
      expect(isNonNegativeInt(building.attackRange)).toBe(true);
      expect(isNonNegativeInt(building.attackCooldownTicks)).toBe(true);
      expect(Array.isArray(building.canTrain)).toBe(true);
    }
  });
});

describe("целостность ссылок между конфигами", () => {
  it("все canTrain ссылаются на существующих юнитов той же фракции", () => {
    const unitById = new Map(units.map((u) => [u.id, u]));
    for (const building of buildings as RawBuilding[]) {
      for (const unitId of building.canTrain) {
        const unit = unitById.get(unitId);
        expect(unit, `битая ссылка: ${building.id} -> ${unitId}`).toBeDefined();
        expect(unit!.faction).toBe(building.faction);
      }
    }
  });

  it("каждый юнит обучается хотя бы в одном здании своей фракции", () => {
    const trainable = new Set(buildings.flatMap((b) => b.canTrain));
    for (const unit of units as RawUnit[]) {
      expect(trainable.has(unit.id), `юнит ${unit.id} нигде не обучается`).toBe(true);
    }
  });

  it("каждая фракция имеет хотя бы одно здание-склад ресурсов", () => {
    for (const faction of FACTIONS) {
      const dropOffs = buildings.filter(
        (b) => b.faction === faction && b.isResourceDropOff,
      );
      expect(dropOffs.length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("src/sim/ не зависит от DOM и аудио", () => {
  const simDir = fileURLToPath(new URL("../src/sim", import.meta.url));
  const forbidden = /\b(window|document|localStorage|AudioContext|HTMLCanvasElement|requestAnimationFrame|canvas)\b/i;

  /** Убирает комментарии: в них разрешено упоминать запрещённые слова (см. AGENTS.md). */
  function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  }

  it("в коде src/sim/ нет запрещённых идентификаторов", () => {
    const files = readdirSync(simDir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = stripComments(readFileSync(join(simDir, file), "utf-8"));
      const match = source.match(forbidden);
      expect(match, `файл ${file} содержит запрещённое: ${match?.[0] ?? ""}`).toBeNull();
    }
  });
});
