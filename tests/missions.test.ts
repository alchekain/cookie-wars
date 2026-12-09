import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import buildings from "../src/data/buildings.json";
import units from "../src/data/units.json";
import { createAiControllerState, runAi, stepWithAi } from "../src/sim/ai";
import { finalizeGameState, getUnitDefinition, makeBuilding, makeUnit } from "../src/sim/engine";
import { getTile, tileIndex } from "../src/sim/map";
import {
  createMissionGameState,
  createMissionMap,
  evaluateMissionOutcome,
  getMissionDefinition,
  listMissionDefinitions,
} from "../src/sim/missions";
import type { GameState, MissionDefinition } from "../src/sim/types";

const unitIds = new Set(units.map((unit) => unit.id));
const buildingDefs = new Map(buildings.map((building) => [building.id, building]));

function expectInsideBounds(mission: MissionDefinition, x: number, y: number, label: string): void {
  expect(x, `${mission.id}: ${label} x`).toBeGreaterThanOrEqual(0);
  expect(y, `${mission.id}: ${label} y`).toBeGreaterThanOrEqual(0);
  expect(x, `${mission.id}: ${label} x`).toBeLessThan(mission.map.width);
  expect(y, `${mission.id}: ${label} y`).toBeLessThan(mission.map.height);
}

describe("сюжетные миссии M4", () => {
  it("в каталоге ровно 5 миссий 01..05", () => {
    const missionsDir = fileURLToPath(new URL("../src/data/missions", import.meta.url));
    expect(readdirSync(missionsDir).filter((file) => file.endsWith(".json")).sort()).toEqual([
      "01.json",
      "02.json",
      "03.json",
      "04.json",
      "05.json",
    ]);
    expect(listMissionDefinitions().map((mission) => mission.id)).toEqual(["01", "02", "03", "04", "05"]);
  });

  it("все миссии используют карты 64x64, валидные id и координаты в границах", () => {
    for (const mission of listMissionDefinitions()) {
      expect(mission.map.width).toBe(64);
      expect(mission.map.height).toBe(64);
      expectInsideBounds(mission, mission.map.playerStart.x, mission.map.playerStart.y, "playerStart");
      expectInsideBounds(mission, mission.map.aiStart.x, mission.map.aiStart.y, "aiStart");

      for (const cluster of mission.map.resourceClusters) {
        expectInsideBounds(mission, cluster.x, cluster.y, "resourceCluster");
        expect(["cookies", "materials"]).toContain(cluster.type);
      }
      for (const placement of mission.startingUnits) {
        expect(unitIds.has(placement.defId), `${mission.id}: ${placement.defId}`).toBe(true);
        expectInsideBounds(mission, placement.x, placement.y, placement.defId);
      }
      for (const placement of mission.startingBuildings) {
        const definition = buildingDefs.get(placement.defId);
        expect(definition, `${mission.id}: ${placement.defId}`).toBeDefined();
        expectInsideBounds(mission, placement.x, placement.y, placement.defId);
        expect(placement.x + definition!.size.x).toBeLessThanOrEqual(mission.map.width);
        expect(placement.y + definition!.size.y).toBeLessThanOrEqual(mission.map.height);
      }

      const map = createMissionMap(mission);
      expect(map.tiles).toHaveLength(64 * 64);
      for (const cluster of mission.map.resourceClusters) {
        expect(getTile(map, cluster), `${mission.id}: кластер на ${cluster.x},${cluster.y}`).toBe(cluster.type);
      }
    }
  });

  it("стартовые здания и юниты не стоят в воде", () => {
    for (const mission of listMissionDefinitions()) {
      const map = createMissionMap(mission);
      for (const unit of mission.startingUnits) {
        expect(getTile(map, unit), `${mission.id}: юнит ${unit.defId}`).not.toBe("water");
      }
      for (const building of mission.startingBuildings) {
        const definition = buildingDefs.get(building.defId)!;
        for (let y = building.y; y < building.y + definition.size.y; y += 1) {
          for (let x = building.x; x < building.x + definition.size.x; x += 1) {
            expect(map.tiles[tileIndex(map, x, y)], `${mission.id}: здание ${building.defId}`).not.toBe("water");
          }
        }
      }
    }
  });

  it("миссии создают игровое состояние и начинаются без победы или поражения", () => {
    for (const mission of listMissionDefinitions()) {
      const state = createMissionGameState(mission);
      expect(state.map.width).toBe(64);
      expect(state.map.height).toBe(64);
      expect(state.units.length).toBe(mission.startingUnits.length);
      expect(state.buildings.length).toBe(mission.startingBuildings.length);
      expect(evaluateMissionOutcome(state, mission)).toBe("playing");
    }
  });

  it("боевые цели используют накопленную статистику после отдыха и уборки", () => {
    const mission = getMissionDefinition("01");
    expect(mission).toBeDefined();
    const state = createMissionGameState(mission!);
    const combatMission: MissionDefinition = {
      ...mission!,
      victory: {
        ...mission!.victory,
        objectives: [
          { type: "tiredEnemyUnits", count: 1 },
          { type: "collapsedEnemyBuildings", count: 1 },
        ],
      },
    };
    const progressed: GameState = {
      ...state,
      combatStats: {
        ...state.combatStats,
        dogs: { tiredEnemyUnits: 1, collapsedEnemyBuildings: 1 },
      },
    };

    expect(progressed.units.every((unit) => unit.status !== "tired" && unit.status !== "resting")).toBe(true);
    expect(progressed.buildings.every((building) => !building.collapsed)).toBe(true);
    expect(evaluateMissionOutcome(progressed, combatMission)).toBe("victory");
  });
});

describe("ИИ-противник M4", () => {
  function stepAiFor(state: GameState, ticks: number, difficulty: "easy" | "normal" | "hard") {
    let ai = createAiControllerState(difficulty, "cats", "dogs");
    let next = state;
    for (let tick = 0; tick < ticks; tick += 1) {
      const result = stepWithAi(next, ai);
      next = result.state;
      ai = result.aiState;
    }
    return { state: next, ai };
  }

  function createSupplyLimitedMission01State(): GameState {
    const mission = getMissionDefinition("01");
    expect(mission).toBeDefined();
    const base = createMissionGameState(mission!);
    return finalizeGameState({
      ...base,
      units: [
        ...base.units,
        makeUnit(100, "cat_defender", "cats", { x: 52, y: 55 }),
        makeUnit(101, "cat_defender", "cats", { x: 52, y: 56 }),
        makeUnit(102, "cat_defender", "cats", { x: 52, y: 57 }),
        makeUnit(103, "cat_defender", "cats", { x: 52, y: 58 }),
        makeUnit(104, "cat_defender", "cats", { x: 53, y: 58 }),
      ],
      resources: {
        ...base.resources,
        cats: { ...base.resources.cats, cookies: 999, materials: 999 },
      },
    });
  }

  it("отдаёт строителям приказы добычи и ставит здания", () => {
    const mission = getMissionDefinition("01");
    expect(mission).toBeDefined();
    const result = stepAiFor(createMissionGameState(mission!), 5, "easy");
    const catBuilders = result.state.units.filter(
      (unit) => unit.faction === "cats" && getUnitDefinition(unit.defId)?.role === "builder",
    );
    expect(catBuilders.some((unit) => unit.order?.type === "harvest" || unit.order?.type === "construct")).toBe(true);
    expect(result.state.buildings.filter((building) => building.faction === "cats").length).toBeGreaterThan(1);
  });

  it("по очереди обучает разные боевые роли, а не только охранников", () => {
    const mission = getMissionDefinition("01");
    expect(mission).toBeDefined();
    const base = createMissionGameState(mission!);
    const withProduction: GameState = {
      ...base,
      buildings: [
        ...base.buildings,
        makeBuilding(100, "cat_school", "cats", { x: 45, y: 55 }, false),
        makeBuilding(101, "cat_workshop", "cats", { x: 45, y: 50 }, false),
      ],
      resources: {
        ...base.resources,
        cats: { ...base.resources.cats, cookies: 999, materials: 999, supplyMax: 99 },
      },
    };
    const expectedRoles = ["cat_defender", "cat_scout", "cat_healer", "cat_ranged", "cat_trickster"];

    for (const [thinkIndex, expectedDefId] of expectedRoles.entries()) {
      const tick = thinkIndex * 100;
      const result = runAi(
        { ...withProduction, tick },
        { ...createAiControllerState("normal", "cats", "dogs"), nextThinkTick: tick },
      );
      const queued = result.state.buildings.flatMap((building) =>
        building.trainingQueue.map((job) => job.unitDefId),
      );
      expect(queued, `think ${thinkIndex}`).toContain(expectedDefId);
    }
  });

  it("со временем обучает новых юнитов", () => {
    const mission = getMissionDefinition("01");
    expect(mission).toBeDefined();
    const initial = createMissionGameState(mission!);
    const initialCatUnits = initial.units.filter((unit) => unit.faction === "cats").length;
    const result = stepAiFor(initial, 260, "easy");
    const cats = result.state.units.filter((unit) => unit.faction === "cats");
    const queued = result.state.buildings.some(
      (building) => building.faction === "cats" && building.trainingQueue.length > 0,
    );
    expect(cats.length > initialCatUnits || queued).toBe(true);
  });

  it("переводит занятых строителей на материалы при их нехватке", () => {
    const mission = getMissionDefinition("03");
    expect(mission).toBeDefined();
    const base = createMissionGameState(mission!);
    const withProduction: GameState = {
      ...base,
      buildings: [
        ...base.buildings,
        makeBuilding(100, "cat_school", "cats", { x: 45, y: 55 }, false),
        makeBuilding(101, "cat_workshop", "cats", { x: 45, y: 50 }, false),
      ],
    };
    const ai = createAiControllerState("normal", "cats", "dogs");
    const first = runAi(withProduction, ai).state;
    const catBuilders = () =>
      first.units.filter((unit) => unit.faction === "cats" && getUnitDefinition(unit.defId)?.role === "builder");
    expect(catBuilders().every((unit) => unit.order?.type === "harvest" && unit.order.resourceType === "cookies")).toBe(true);

    const withoutMaterials: GameState = {
      ...first,
      resources: {
        ...first.resources,
        cats: { ...first.resources.cats, cookies: 260, materials: 0 },
      },
    };
    const second = runAi(withoutMaterials, ai).state;
    const reassigned = second.units.filter(
      (unit) => unit.faction === "cats" && getUnitDefinition(unit.defId)?.role === "builder",
    );
    expect(reassigned.length).toBeGreaterThan(0);
    expect(reassigned.every((unit) => unit.order?.type === "harvest" && unit.order.resourceType === "materials")).toBe(true);
  });

  it("не ставит второй домик, пока первый ещё строится", () => {
    const supplyLimited = createSupplyLimitedMission01State();
    const ai = createAiControllerState("hard", "cats", "dogs");
    const first = runAi(supplyLimited, ai).state;
    const second = runAi(first, ai).state;
    const housesUnderConstruction = second.buildings.filter(
      (building) =>
        building.faction === "cats" &&
        building.underConstruction &&
        building.defId === "cat_house",
    );

    expect(housesUnderConstruction).toHaveLength(1);
    const house = housesUnderConstruction[0];
    const houseBuilders = second.units.filter(
      (unit) => unit.order?.type === "construct" && unit.order.buildingId === house.id,
    );
    expect(houseBuilders).toHaveLength(2);
    expect(second.buildings.some((building) => building.defId === "cat_school")).toBe(false);
  });

  it("возвращает отдохнувших строителей к недостроенному домику", () => {
    const supplyLimited = createSupplyLimitedMission01State();
    const ai = createAiControllerState("hard", "cats", "dogs");
    const first = runAi(supplyLimited, ai).state;
    const house = first.buildings.find(
      (building) => building.faction === "cats" && building.underConstruction && building.defId === "cat_house",
    );
    expect(house).toBeDefined();

    const recovered: GameState = {
      ...first,
      units: first.units.map((unit) =>
        unit.faction === "cats" && getUnitDefinition(unit.defId)?.role === "builder"
          ? { ...unit, status: "idle", order: null, target: null, path: undefined, pathIndex: undefined }
          : unit,
      ),
    };
    const second = runAi(recovered, ai).state;
    const houseBuilders = second.units.filter(
      (unit) => unit.order?.type === "construct" && unit.order.buildingId === house!.id,
    );

    expect(houseBuilders.length).toBeGreaterThan(0);
    expect(second.buildings.filter(
      (building) => building.faction === "cats" && building.underConstruction && building.defId === "cat_house",
    )).toHaveLength(1);
  });

  it("запускает боевую волну к базе игрока", () => {
    const mission = getMissionDefinition("02");
    expect(mission).toBeDefined();
    const initial = createMissionGameState(mission!);
    let ai = createAiControllerState("normal", "cats", "dogs");
    ai = { ...ai, nextWaveTick: 0 };
    const result = stepWithAi(initial, ai);
    const waveUnit = result.state.units.find(
      (unit) => unit.faction === "cats" && getUnitDefinition(unit.defId)?.role === "defender",
    );
    expect(result.aiState.waveIndex).toBe(1);
    expect(waveUnit?.order?.type).toBe("attack");
  });

  it("применяет множитель сбора из конфигурации сложности", () => {
    const mission = getMissionDefinition("01");
    const result = stepAiFor(createMissionGameState(mission!), 2, "hard");
    const builder = result.state.units.find(
      (unit) => unit.faction === "cats" && getUnitDefinition(unit.defId)?.role === "builder",
    );
    expect(builder?.gatherRateMultiplier).toBe(1.25);
  });
});
