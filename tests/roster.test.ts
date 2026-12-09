import { describe, expect, it } from "vitest";
import buildingsJson from "../src/data/buildings.json";
import unitsJson from "../src/data/units.json";
import { queueUnitTraining, validateBuildingPlacement } from "../src/sim/engine";
import { createFogGrid } from "../src/sim/fog";
import { createFilledMap } from "../src/sim/map";
import type { Building, BuildingDef, GameState, UnitDef } from "../src/sim/types";

const buildingDefs = buildingsJson as unknown as BuildingDef[];
const unitDefs = unitsJson as unknown as UnitDef[];

function completedBuilding(def: BuildingDef): Building {
  return {
    id: 1,
    defId: def.id,
    faction: def.faction,
    pos: { x: 1, y: 1 },
    hp: def.maxHp,
    buildProgress: 1,
    underConstruction: false,
    trainingQueue: [],
    attackCooldownTicks: 0,
    collapsed: false,
    collapseTicksRemaining: 0,
  };
}

function createState(buildings: Building[] = []): GameState {
  const map = createFilledMap(64, 64, "grass", "roster-test");
  return {
    tick: 0,
    map,
    units: [],
    buildings,
    resources: {
      dogs: { cookies: 9999, materials: 9999, supplyUsed: 0, supplyMax: 100 },
      cats: { cookies: 9999, materials: 9999, supplyUsed: 0, supplyMax: 100 },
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

describe("полный состав юнитов и зданий M3", () => {
  it("все 10 зданий проходят базовую валидацию постройки для своей фракции", () => {
    for (const definition of buildingDefs) {
      const state = createState();
      expect(
        validateBuildingPlacement(state, definition.faction, definition.id, { x: 8, y: 8 }),
        definition.id,
      ).toEqual({ valid: true });
    }
  });

  it("все 12 юнитов можно поставить в очередь в здании, которое их обучает", () => {
    const trained = new Set<string>();
    for (const buildingDef of buildingDefs) {
      for (const unitDefId of buildingDef.canTrain) {
        const state = createState([completedBuilding(buildingDef)]);
        const queued = queueUnitTraining(state, 1, unitDefId);
        expect(queued.buildings[0].trainingQueue, unitDefId).toHaveLength(1);
        trained.add(unitDefId);
      }
    }
    expect([...trained].sort()).toEqual(unitDefs.map((unit) => unit.id).sort());
  });
});
