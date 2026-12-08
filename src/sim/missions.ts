import mission01 from "../data/missions/01.json";
import mission02 from "../data/missions/02.json";
import mission03 from "../data/missions/03.json";
import mission04 from "../data/missions/04.json";
import mission05 from "../data/missions/05.json";
import { finalizeGameState, getBuildingDefinition, getUnitDefinition, makeBuilding, makeUnit } from "./engine";
import { createFogGrid } from "./fog";
import { createFilledMap, tileIndex } from "./map";
import type {
  GameState,
  MapDef,
  MissionDefinition,
  MissionObjective,
  TileType,
  Vec2,
} from "./types";

const RESOURCE_CLUSTER_OFFSETS: Vec2[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: -1, y: 1 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
  { x: 0, y: 2 },
];

export const MISSIONS: MissionDefinition[] = [
  mission01 as unknown as MissionDefinition,
  mission02 as unknown as MissionDefinition,
  mission03 as unknown as MissionDefinition,
  mission04 as unknown as MissionDefinition,
  mission05 as unknown as MissionDefinition,
];

export function listMissionDefinitions(): MissionDefinition[] {
  return [...MISSIONS].sort((a, b) => a.id.localeCompare(b.id));
}

export function getMissionDefinition(id: string): MissionDefinition | undefined {
  return MISSIONS.find((mission) => mission.id === id);
}

function setTile(map: MapDef, x: number, y: number, tile: TileType): void {
  const index = tileIndex(map, x, y);
  if (index >= 0) {
    map.tiles[index] = tile;
  }
}

export function createMissionMap(mission: MissionDefinition): MapDef {
  const spec = mission.map;
  const map = createFilledMap(spec.width, spec.height, "grass", `mission-${mission.id}`);
  map.name = mission.title;

  for (const rect of spec.waterRects) {
    for (let y = rect.y; y < rect.y + rect.height; y += 1) {
      for (let x = rect.x; x < rect.x + rect.width; x += 1) {
        setTile(map, x, y, "water");
      }
    }
  }
  for (const circle of spec.waterCircles) {
    for (let y = circle.y - circle.radius; y <= circle.y + circle.radius; y += 1) {
      for (let x = circle.x - circle.radius; x <= circle.x + circle.radius; x += 1) {
        const dx = x - circle.x;
        const dy = y - circle.y;
        if (dx * dx + dy * dy <= circle.radius * circle.radius) {
          setTile(map, x, y, "water");
        }
      }
    }
  }
  for (const cluster of spec.resourceClusters) {
    for (const offset of RESOURCE_CLUSTER_OFFSETS) {
      setTile(map, cluster.x + offset.x, cluster.y + offset.y, cluster.type);
    }
  }
  for (const road of spec.roads) {
    for (let y = road.y; y < road.y + road.height; y += 1) {
      for (let x = road.x; x < road.x + road.width; x += 1) {
        setTile(map, x, y, "road");
      }
    }
  }

  map.startPositions = [
    { ...spec.playerStart },
    { ...spec.aiStart },
  ];
  return map;
}

export function createMissionGameState(mission: MissionDefinition): GameState {
  const map = createMissionMap(mission);
  let nextUnitId = 1;
  let nextBuildingId = 1;
  const units = mission.startingUnits.map((placement) => {
    const definition = getUnitDefinition(placement.defId);
    if (!definition) {
      throw new Error(`В миссии ${mission.id} неизвестный юнит ${placement.defId}`);
    }
    const unit = makeUnit(nextUnitId, placement.defId, definition.faction, { x: placement.x, y: placement.y });
    nextUnitId += 1;
    return unit;
  });
  const buildings = mission.startingBuildings.map((placement) => {
    const definition = getBuildingDefinition(placement.defId);
    if (!definition) {
      throw new Error(`В миссии ${mission.id} неизвестное здание ${placement.defId}`);
    }
    const building = makeBuilding(nextBuildingId, placement.defId, definition.faction, {
      x: placement.x,
      y: placement.y,
    }, false);
    nextBuildingId += 1;
    return building;
  });

  return finalizeGameState({
    tick: 0,
    map,
    units,
    buildings,
    resources: {
      dogs: { ...mission.startingResources.dogs, supplyUsed: 0, supplyMax: 0 },
      cats: { ...mission.startingResources.cats, supplyUsed: 0, supplyMax: 0 },
    },
    fog: {
      dogs: createFogGrid(map.width, map.height),
      cats: createFogGrid(map.width, map.height),
    },
    projectiles: [],
    traps: [],
  });
}

function operationalPlayerBuildings(state: GameState, mission: MissionDefinition) {
  return state.buildings.filter(
    (building) => building.faction === mission.playerFaction && !building.underConstruction && !building.collapsed,
  );
}

function objectiveMet(state: GameState, mission: MissionDefinition, objective: MissionObjective): boolean {
  const playerResources = state.resources[mission.playerFaction];
  switch (objective.type) {
    case "resources":
      return playerResources.cookies >= objective.cookies && playerResources.materials >= objective.materials;
    case "buildingCount":
      return (
        operationalPlayerBuildings(state, mission).filter(
          (building) => getBuildingDefinition(building.defId)?.kind === objective.kind,
        ).length >= objective.count
      );
    case "unitCount":
      return (
        state.units.filter(
          (unit) => unit.faction === mission.playerFaction && getUnitDefinition(unit.defId)?.role === objective.role,
        ).length >= objective.count
      );
    case "visibleTiles":
      return state.fog[mission.playerFaction].filter((fog) => fog !== "hidden").length >= objective.count;
    case "tiredEnemyUnits":
      return (
        state.units.filter(
          (unit) =>
            unit.faction === mission.aiFaction &&
            (unit.hp <= 0 || unit.status === "tired" || unit.status === "resting"),
        ).length >= objective.count
      );
    case "collapsedEnemyBuildings":
      return (
        state.buildings.filter((building) => building.faction === mission.aiFaction && building.collapsed).length >=
        objective.count
      );
    case "enemyBuildingsRemaining":
      return (
        state.buildings.filter((building) => building.faction === mission.aiFaction && !building.collapsed).length <=
        objective.count
      );
  }
}

export type MissionOutcome = "playing" | "victory" | "defeat";

export function evaluateMissionOutcome(state: GameState, mission: MissionDefinition): MissionOutcome {
  if (mission.victory.objectives.every((objective) => objectiveMet(state, mission, objective))) {
    return "victory";
  }

  if (mission.defeat.type === "townhall") {
    const townhall = state.buildings.find(
      (building) =>
        building.faction === mission.playerFaction &&
        !building.collapsed &&
        getBuildingDefinition(building.defId)?.kind === "townhall",
    );
    return townhall ? "playing" : "defeat";
  }

  const activePlayerUnits = state.units.filter(
    (unit) => unit.faction === mission.playerFaction && unit.status !== "tired" && unit.status !== "resting",
  );
  return activePlayerUnits.length > 0 ? "playing" : "defeat";
}

export function describeMissionObjective(objective: MissionObjective): string {
  switch (objective.type) {
    case "resources":
      return `Собери ${objective.cookies} печенек и ${objective.materials} материалов`;
    case "buildingCount":
      return `Построй зданий: ${objective.count}`;
    case "unitCount":
      return `Подготовь друзей: ${objective.count}`;
    case "visibleTiles":
      return "Разведай туман войны";
    case "tiredEnemyUnits":
      return "Переиграй гостей в мягкую игру";
    case "collapsedEnemyBuildings":
      return `Аккуратно сложи зданий противника: ${objective.count}`;
    case "enemyBuildingsRemaining":
      return "Очисти базу противника";
  }
}
