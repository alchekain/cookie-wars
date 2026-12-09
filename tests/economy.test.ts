import { describe, expect, it } from "vitest";
import {
  getBuildingDefinition,
  getUnitDefinition,
  isAdjacentToBuilding,
  orderHarvest,
  orderMove,
  placeBuilding,
  queueUnitTraining,
  step,
  validateBuildingPlacement,
} from "../src/sim/engine";
import { createFogGrid } from "../src/sim/fog";
import { createFilledMap, tileIndex } from "../src/sim/map";
import type { Building, GameState, Unit, Vec2 } from "../src/sim/types";

function makeUnit(id: number, defId: string, pos: Vec2): Unit {
  const definition = getUnitDefinition(defId);
  if (!definition) {
    throw new Error(`нет юнита ${defId}`);
  }
  return {
    id,
    defId,
    faction: definition.faction,
    pos,
    hp: definition.maxHp,
    status: "idle",
    target: null,
    cargo: null,
    order: null,
    attackCooldownTicks: 0,
    abilityCooldownTicks: 0,
    slowUntilTick: 0,
    slowMultiplier: 1,
  };
}

function makeBuilding(id: number, defId: string, pos: Vec2): Building {
  const definition = getBuildingDefinition(defId);
  if (!definition) {
    throw new Error(`нет здания ${defId}`);
  }
  return {
    id,
    defId,
    faction: definition.faction,
    pos,
    hp: definition.maxHp,
    buildProgress: 1,
    underConstruction: false,
    trainingQueue: [],
    attackCooldownTicks: 0,
    collapsed: false,
    collapseTicksRemaining: 0,
  };
}

function createEconomyState(): GameState {
  const map = createFilledMap(14, 14, "grass", "economy-test");
  map.tiles[tileIndex(map, 8, 6)] = "cookies";
  map.tiles[tileIndex(map, 8, 7)] = "materials";
  return {
    tick: 0,
    map,
    units: [makeUnit(1, "dog_builder", { x: 6, y: 3 }), makeUnit(2, "dog_builder", { x: 6, y: 4 })],
    buildings: [makeBuilding(1, "dog_townhall", { x: 1, y: 1 })],
    resources: {
      dogs: { cookies: 300, materials: 200, supplyUsed: 2, supplyMax: 12 },
      cats: { cookies: 0, materials: 0, supplyUsed: 0, supplyMax: 0 },
    },
    fog: {
      dogs: createFogGrid(map.width, map.height).map(() => "visible"),
      cats: createFogGrid(map.width, map.height),
    },
    projectiles: [],
    traps: [],
    combatStats: {
      dogs: { tiredEnemyUnits: 0, collapsedEnemyBuildings: 0 },
      cats: { tiredEnemyUnits: 0, collapsedEnemyBuildings: 0 },
    },
  };
}

function stepUntil(state: GameState, predicate: (state: GameState) => boolean, maxTicks: number): GameState {
  let next = state;
  for (let tick = 0; tick < maxTicks && !predicate(next); tick += 1) {
    next = step(next);
  }
  return next;
}

describe("экономика и строительство M2", () => {
  it("строитель циклически добывает печеньки и возвращает их в Ратушу", () => {
    let state = orderHarvest(createEconomyState(), [1], { x: 8, y: 6 });
    expect(state.units[0].order?.type).toBe("harvest");

    state = stepUntil(state, (current) => current.resources.dogs.cookies >= 310, 1000);
    expect(state.resources.dogs.cookies).toBe(310);

    state = stepUntil(state, (current) => current.resources.dogs.cookies >= 320, 1000);
    expect(state.resources.dogs.cookies).toBe(320);
    expect(state.units[0].cargo).toBeNull();
    expect(state.units[0].order?.type).toBe("harvest");
  });

  it("строитель добывает стройматериалы и возвращает их в Ратушу", () => {
    let state = orderHarvest(createEconomyState(), [1], { x: 8, y: 7 });
    state = stepUntil(state, (current) => current.resources.dogs.materials >= 210, 1000);
    expect(state.resources.dogs.materials).toBe(210);
    expect(state.units[0].order?.type).toBe("harvest");
  });

  it("при смене ресурса сначала доносит уже собранный груз", () => {
    let state = orderHarvest(createEconomyState(), [1], { x: 8, y: 6 });
    state = stepUntil(state, (current) => current.units[0].cargo?.type === "cookies", 1000);
    expect(state.resources.dogs.cookies).toBe(300);

    state = orderHarvest(state, [1], { x: 8, y: 7 });
    expect(state.units[0].cargo?.type).toBe("cookies");
    expect(state.units[0].order?.type).toBe("harvest");

    state = stepUntil(state, (current) => current.resources.dogs.cookies >= 310, 1000);
    expect(state.resources.dogs.cookies).toBe(310);
    expect(state.resources.dogs.materials).toBe(200);

    state = stepUntil(state, (current) => current.resources.dogs.materials >= 210, 1000);
    expect(state.resources.dogs.materials).toBe(210);
  });

  it("валидирует постановку здания по тайлам, туману, пересечению и ресурсам", () => {
    const state = createEconomyState();
    expect(validateBuildingPlacement(state, "dogs", "dog_house", { x: 7, y: 1 })).toEqual({ valid: true });

    const waterState = createEconomyState();
    waterState.map.tiles[tileIndex(waterState.map, 7, 1)] = "water";
    expect(validateBuildingPlacement(waterState, "dogs", "dog_house", { x: 7, y: 1 }).reason).toBe(
      "not-walkable",
    );

    expect(validateBuildingPlacement(state, "dogs", "dog_house", { x: 1, y: 1 }).reason).toBe("overlap");
    expect(validateBuildingPlacement(state, "dogs", "dog_house", { x: 8, y: 6 }).reason).toBe("resource");
    expect(validateBuildingPlacement(state, "dogs", "dog_school", { x: 5, y: 2 }).reason).toBe("occupied");
    expect(validateBuildingPlacement(state, "dogs", "dog_house", { x: 13, y: 13 }).reason).toBe(
      "out-of-bounds",
    );

    const hiddenState: GameState = {
      ...state,
      fog: { ...state.fog, dogs: state.fog.dogs.map(() => "hidden") },
    };
    expect(validateBuildingPlacement(hiddenState, "dogs", "dog_house", { x: 7, y: 1 }).reason).toBe("hidden");

    const poorState: GameState = {
      ...state,
      resources: {
        ...state.resources,
        dogs: { ...state.resources.dogs, cookies: 0 },
      },
    };
    expect(validateBuildingPlacement(poorState, "dogs", "dog_house", { x: 7, y: 1 }).reason).toBe(
      "not-enough-resources",
    );

    const exploredState: GameState = {
      ...state,
      fog: { ...state.fog, dogs: state.fog.dogs.map(() => "explored") },
    };
    expect(validateBuildingPlacement(exploredState, "dogs", "dog_house", { x: 7, y: 1 }).valid).toBe(true);
  });

  it("ставит здание с 1 HP, списывает ресурсы и завершает постройку строителями", () => {
    let state = placeBuilding(createEconomyState(), "dogs", "dog_house", { x: 7, y: 1 }, [1, 2]);
    const placed = state.buildings.find((building) => building.defId === "dog_house");

    expect(placed).toBeDefined();
    expect(placed?.hp).toBe(1);
    expect(placed?.underConstruction).toBe(true);
    expect(state.resources.dogs.cookies).toBe(220);
    expect(state.resources.dogs.materials).toBe(160);
    expect(state.units.every((unit) => unit.order?.type === "construct")).toBe(true);

    state = stepUntil(state, (current) => !current.buildings[1].underConstruction, 500);
    expect(state.buildings[1].buildProgress).toBe(1);
    expect(state.buildings[1].hp).toBe(300);
    expect(state.resources.dogs.supplyMax).toBe(20);
    expect(state.units.every((unit) => unit.order === null)).toBe(true);
  });

  it("перестраивает активный маршрут вокруг нового здания", () => {
    let state = orderMove(createEconomyState(), 1, { x: 10, y: 3 });
    state = placeBuilding(state, "dogs", "dog_house", { x: 7, y: 2 }, []);
    expect(state.buildings).toHaveLength(2);

    for (let tick = 0; tick < 200 && state.units[0].status === "moving"; tick += 1) {
      state = step(state);
      const tile = { x: Math.round(state.units[0].pos.x), y: Math.round(state.units[0].pos.y) };
      const insideFootprint = tile.x >= 7 && tile.x <= 8 && tile.y >= 2 && tile.y <= 3;
      expect(insideFootprint).toBe(false);
    }

    expect(state.units[0].status).toBe("idle");
    expect(state.units[0].pos).toEqual({ x: 10, y: 3 });
  });

  it("использует видимый тайл юнита как старт объезда нового здания", () => {
    const base = createEconomyState();
    const startState: GameState = {
      ...base,
      units: [{ ...base.units[0], pos: { x: 10, y: 3 } }, base.units[1]],
    };
    let state = orderMove(startState, 1, { x: 5, y: 3 });
    for (let tick = 0; tick < 24; tick += 1) {
      state = step(state);
    }
    expect(state.units[0].pos.x).toBeGreaterThan(8.5);
    expect(state.units[0].pos.x).toBeLessThan(9);

    state = placeBuilding(state, "dogs", "dog_house", { x: 7, y: 2 }, []);
    expect(state.buildings).toHaveLength(2);
    state = step(state);

    expect(state.units[0].path?.[0]).toEqual({ x: 9, y: 3 });
    for (let tick = 0; tick < 200 && state.units[0].status === "moving"; tick += 1) {
      state = step(state);
      const tile = { x: Math.round(state.units[0].pos.x), y: Math.round(state.units[0].pos.y) };
      const insideFootprint = tile.x >= 7 && tile.x <= 8 && tile.y >= 2 && tile.y <= 3;
      expect(insideFootprint).toBe(false);
    }
    expect(state.units[0].pos).toEqual({ x: 5, y: 3 });
  });

  it("не даёт обучить юнита при заполненном supply и резервирует место очередью", () => {
    const state = createEconomyState();
    const extraUnits = Array.from({ length: 9 }, (_, index) =>
      makeUnit(10 + index, "dog_builder", { x: 9 + (index % 3), y: 9 + Math.floor(index / 3) }),
    );
    const fullState: GameState = {
      ...state,
      units: [...state.units, ...extraUnits],
      resources: {
        ...state.resources,
        dogs: { ...state.resources.dogs, supplyUsed: 11 },
      },
    };

    const queued = queueUnitTraining(fullState, 1, "dog_builder");
    expect(queued.buildings[0].trainingQueue).toHaveLength(1);
    expect(queued.resources.dogs.supplyUsed).toBe(12);

    const rejected = queueUnitTraining(queued, 1, "dog_builder");
    expect(rejected.buildings[0].trainingQueue).toHaveLength(1);
    expect(rejected.resources.dogs.cookies).toBe(queued.resources.dogs.cookies);
  });

  it("детерминированно тикает очередь найма и спавнит юнита рядом с Ратушей", () => {
    let state = queueUnitTraining(createEconomyState(), 1, "dog_builder");
    expect(state.resources.dogs.cookies).toBe(280);
    expect(state.resources.dogs.materials).toBe(190);
    expect(state.resources.dogs.supplyUsed).toBe(3);
    expect(state.buildings[0].trainingQueue[0].remainingTicks).toBe(200);

    for (let i = 0; i < 199; i += 1) {
      state = step(state);
    }
    expect(state.units).toHaveLength(2);
    expect(state.buildings[0].trainingQueue[0].remainingTicks).toBe(1);

    state = step(state);
    expect(state.units).toHaveLength(3);
    expect(state.buildings[0].trainingQueue).toHaveLength(0);
    const trained = state.units[2];
    expect(trained.defId).toBe("dog_builder");
    expect(isAdjacentToBuilding(trained.pos, state.buildings[0])).toBe(true);
    expect(state.resources.dogs.supplyUsed).toBe(3);
  });
});
