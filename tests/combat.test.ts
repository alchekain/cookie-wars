import { describe, expect, it } from "vitest";
import {
  getBuildingDefinition,
  getUnitDefinition,
  orderAttack,
  orderContextCommand,
  step,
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

function createCombatState(units: Unit[], buildings: Building[] = []): GameState {
  const map = createFilledMap(18, 18, "grass", "combat-test");
  return {
    tick: 0,
    map,
    units,
    buildings,
    resources: {
      dogs: { cookies: 0, materials: 0, supplyUsed: 0, supplyMax: 0 },
      cats: { cookies: 0, materials: 0, supplyUsed: 0, supplyMax: 0 },
    },
    fog: {
      dogs: createFogGrid(map.width, map.height).map(() => "visible"),
      cats: createFogGrid(map.width, map.height).map(() => "visible"),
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

describe("дружеский бой и способности M3", () => {
  it("юнит при 0 HP становится tired, остаётся в игре и уходит отдыхать домой", () => {
    const attacker = makeUnit(1, "dog_defender", { x: 5, y: 5 });
    const target = makeUnit(2, "cat_builder", { x: 6, y: 5 });
    const home = makeBuilding(1, "cat_house", { x: 8, y: 4 });
    const initialUnitCount = 2;
    let state = orderAttack(createCombatState([attacker, target], [home]), [1], "unit", 2);

    state = stepUntil(state, (current) => current.units[1].status === "tired", 500);

    expect(state.units).toHaveLength(initialUnitCount);
    expect(state.units[1].hp).toBe(0);
    expect(state.units[1].status).toBe("tired");
    expect(state.combatStats.dogs.tiredEnemyUnits).toBe(1);

    state = stepUntil(
      state,
      (current) => current.units[1].status === "resting" || current.units[1].order?.type === "rest",
      20,
    );
    expect(state.units).toHaveLength(initialUnitCount);
    expect(state.units[1].order?.type).toBe("rest");
  });

  it("уставший юнит восстанавливает HP дома и снова становится готовым", () => {
    const target = makeUnit(1, "cat_builder", { x: 6, y: 5 });
    const home = makeBuilding(1, "cat_house", { x: 8, y: 4 });
    const tiredTarget: Unit = { ...target, hp: 0, status: "tired" };
    let state = createCombatState([tiredTarget], [home]);

    state = stepUntil(state, (current) => current.units[0].status === "resting", 200);
    expect(state.units[0].status).toBe("resting");

    state = stepUntil(state, (current) => current.units[0].status === "idle", 200);
    expect(state.units[0].hp).toBe(getUnitDefinition("cat_builder")?.maxHp);
    expect(state.units[0].order).toBeNull();
  });

  it("healer автоматически лечит ближнего раненого друга", () => {
    const healer = makeUnit(1, "dog_healer", { x: 5, y: 5 });
    const defender = { ...makeUnit(2, "dog_defender", { x: 6, y: 5 }), hp: 50 };
    let state = createCombatState([healer, defender]);

    state = step(state);

    expect(state.units[1].hp).toBe(55);
    expect(state.units[0].abilityCooldownTicks).toBeGreaterThan(0);
  });

  it("trickster ставит временную ловушку, которая замедляет наступившего врага", () => {
    const trickster = makeUnit(1, "dog_trickster", { x: 5, y: 5 });
    const enemy = makeUnit(2, "cat_defender", { x: 7, y: 5 });
    let state = createCombatState([trickster, enemy]);

    state = step(state);
    expect(state.traps).toHaveLength(1);

    state = stepUntil(state, (current) => current.units[1].slowUntilTick > current.tick, 200);
    expect(state.units[1].slowUntilTick).toBeGreaterThan(state.tick);
    expect(state.units[1].slowMultiplier).toBe(0.5);
    expect(state.traps).toHaveLength(0);
  });

  it("башня автоматически стреляет мягкими снарядами по врагу в радиусе", () => {
    const tower = makeBuilding(1, "dog_tower", { x: 5, y: 5 });
    const enemy = makeUnit(1, "cat_defender", { x: 8, y: 5 });
    let state = createCombatState([enemy], [tower]);

    state = step(state);

    expect(state.projectiles).toHaveLength(1);
    expect(state.projectiles[0].faction).toBe("dogs");
    expect(state.projectiles[0].targetKind).toBe("unit");
    expect(state.projectiles[0].targetId).toBe(enemy.id);

    state = stepUntil(state, (current) => current.units[0].hp < enemy.hp, 20);
    expect(state.units[0].hp).toBeLessThan(enemy.hp);
  });

  it("контекстный приказ узнаёт врага по центру его тайла во время движения", () => {
    const attacker = makeUnit(1, "dog_defender", { x: 5, y: 5 });
    const movingEnemy = { ...makeUnit(2, "cat_defender", { x: 7, y: 5 }), pos: { x: 7.6, y: 5.1 } };
    const state = orderContextCommand(createCombatState([attacker, movingEnemy]), [1], { x: 8, y: 5 });

    expect(state.units[0].order).toEqual({ type: "attack", targetKind: "unit", targetId: 2 });
  });

  it("контекстный приказ не находит врага в неразведанном тумане войны", () => {
    const attacker = makeUnit(1, "dog_defender", { x: 5, y: 5 });
    const hiddenEnemy = makeUnit(2, "cat_scout", { x: 8, y: 5 });
    const initial = createCombatState([attacker, hiddenEnemy]);
    const hiddenState: GameState = {
      ...initial,
      fog: {
        ...initial.fog,
        dogs: initial.fog.dogs.map((value, index) =>
          index === tileIndex(initial.map, 8, 5) ? "hidden" : value,
        ),
      },
    };
    const state = orderContextCommand(hiddenState, [1], { x: 8, y: 5 });

    expect(state.units[0].order?.type).toBe("move");
  });

  it("контекстный приказ не находит вражеское здание в неразведанном тумане войны", () => {
    const attacker = makeUnit(1, "dog_defender", { x: 5, y: 5 });
    const hiddenHouse = makeBuilding(1, "cat_house", { x: 8, y: 5 });
    const initial = createCombatState([attacker], [hiddenHouse]);
    const hiddenState: GameState = {
      ...initial,
      fog: {
        ...initial.fog,
        dogs: initial.fog.dogs.map((value, index) =>
          index === tileIndex(initial.map, 8, 5) ? "hidden" : value,
        ),
      },
    };
    const state = orderContextCommand(hiddenState, [1], { x: 8, y: 5 });

    expect(state.units[0].order?.type).toBe("move");
  });

  it("ближний боец подходит к стороне здания, а не застревает на дальнем углу", () => {
    const attacker = makeUnit(1, "dog_defender", { x: 5, y: 5 });
    const house = makeBuilding(1, "cat_house", { x: 7, y: 7 });
    let state = orderAttack(createCombatState([attacker], [house]), [1], "building", 1);

    expect(state.units[0].target).not.toEqual({ x: 6, y: 6 });
    state = stepUntil(state, (current) => current.buildings[0].hp < house.hp, 500);
    expect(state.buildings[0].hp).toBeLessThan(house.hp);
  });

  it("здание при 0 HP аккуратно складывается, а затем чисто убирается с карты", () => {
    const attacker = makeUnit(1, "dog_ranged", { x: 5, y: 5 });
    const house = { ...makeBuilding(1, "cat_house", { x: 7, y: 5 }), hp: 5 };
    let state = orderAttack(createCombatState([attacker], [house]), [1], "building", 1);

    state = stepUntil(state, (current) => current.buildings[0]?.collapsed === true, 100);
    expect(state.buildings[0].collapsed).toBe(true);
    expect(state.buildings[0].hp).toBe(0);
    expect(state.combatStats.dogs.collapsedEnemyBuildings).toBe(1);

    state = stepUntil(state, (current) => current.buildings.length === 0, 250);
    expect(state.buildings).toHaveLength(0);
    expect(state.combatStats.dogs.collapsedEnemyBuildings).toBe(1);
  });
});
