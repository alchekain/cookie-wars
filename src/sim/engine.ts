import buildingsJson from "../data/buildings.json";
import unitsJson from "../data/units.json";
import { createFogGrid, updateFog, type VisionSource } from "./fog";
import { createDemoMap, getTile, inBounds, isWalkable, tileIndex } from "./map";
import { findPath } from "./pathfinding";
import type {
  Building,
  BuildingDef,
  ConstructOrder,
  Faction,
  GameState,
  HarvestOrder,
  MoveOrder,
  PlayerResources,
  ResourceType,
  Unit,
  UnitDef,
  UnitOrder,
  Vec2,
} from "./types";

export const TICKS_PER_SECOND = 20;
export const SECONDS_PER_TICK = 1 / TICKS_PER_SECOND;

const unitDefinitions = new Map<string, UnitDef>(
  (unitsJson as unknown as UnitDef[]).map((definition) => [definition.id, definition]),
);
const buildingDefinitions = new Map<string, BuildingDef>(
  (buildingsJson as unknown as BuildingDef[]).map((definition) => [definition.id, definition]),
);

export function getUnitDefinition(defId: string): UnitDef | undefined {
  return unitDefinitions.get(defId);
}

export function getBuildingDefinition(defId: string): BuildingDef | undefined {
  return buildingDefinitions.get(defId);
}

function visionRadiusForUnit(unit: Unit): number {
  const definition = getUnitDefinition(unit.defId);
  return definition?.role === "scout" ? 8 : 5;
}

function buildingCenter(building: Building): Vec2 {
  const definition = getBuildingDefinition(building.defId);
  return {
    x: building.pos.x + (definition?.size.x ?? 1) / 2,
    y: building.pos.y + (definition?.size.y ?? 1) / 2,
  };
}

function collectVisionSources(state: GameState, faction: Faction): VisionSource[] {
  const unitSources = state.units
    .filter((unit) => unit.faction === faction)
    .map((unit) => ({ pos: unit.pos, radius: visionRadiusForUnit(unit) }));
  const buildingSources = state.buildings
    .filter((building) => building.faction === faction)
    .map((building) => ({ pos: buildingCenter(building), radius: 6 }));
  return [...unitSources, ...buildingSources];
}

function refreshFog(state: GameState): GameState {
  return {
    ...state,
    fog: {
      dogs: updateFog(
        state.map.width,
        state.map.height,
        state.fog.dogs,
        collectVisionSources(state, "dogs"),
      ),
      cats: updateFog(
        state.map.width,
        state.map.height,
        state.fog.cats,
        collectVisionSources(state, "cats"),
      ),
    },
  };
}

function makeUnit(id: number, defId: string, faction: Faction, pos: Vec2): Unit {
  const definition = getUnitDefinition(defId);
  if (!definition) {
    throw new Error(`Неизвестный юнит: ${defId}`);
  }
  return {
    id,
    defId,
    faction,
    pos: { ...pos },
    hp: definition.maxHp,
    status: "idle",
    target: null,
    cargo: null,
    order: null,
  };
}

function makeBuilding(
  id: number,
  defId: string,
  faction: Faction,
  pos: Vec2,
  underConstruction: boolean,
): Building {
  const definition = getBuildingDefinition(defId);
  if (!definition) {
    throw new Error(`Неизвестное здание: ${defId}`);
  }
  return {
    id,
    defId,
    faction,
    pos: { ...pos },
    hp: underConstruction ? 1 : definition.maxHp,
    buildProgress: underConstruction ? 0 : 1,
    underConstruction,
    trainingQueue: [],
  };
}

function deriveSupply(state: GameState, faction: Faction): Pick<PlayerResources, "supplyUsed" | "supplyMax"> {
  let supplyUsed = 0;
  for (const unit of state.units) {
    if (unit.faction === faction) {
      supplyUsed += getUnitDefinition(unit.defId)?.supply ?? 0;
    }
  }

  let supplyMax = 0;
  for (const building of state.buildings) {
    if (building.faction !== faction) {
      continue;
    }
    const buildingDefinition = getBuildingDefinition(building.defId);
    if (!buildingDefinition) {
      continue;
    }
    if (!building.underConstruction) {
      supplyMax += buildingDefinition.supplyProvided;
    }
    for (const job of building.trainingQueue) {
      supplyUsed += getUnitDefinition(job.unitDefId)?.supply ?? 0;
    }
  }

  return { supplyUsed, supplyMax };
}

function withDerivedSupply(state: GameState): GameState {
  const dogs = deriveSupply(state, "dogs");
  const cats = deriveSupply(state, "cats");
  const resources: Record<Faction, PlayerResources> = {
    dogs: { ...state.resources.dogs, ...dogs },
    cats: { ...state.resources.cats, ...cats },
  };

  if (
    resources.dogs.supplyUsed === state.resources.dogs.supplyUsed &&
    resources.dogs.supplyMax === state.resources.dogs.supplyMax &&
    resources.cats.supplyUsed === state.resources.cats.supplyUsed &&
    resources.cats.supplyMax === state.resources.cats.supplyMax
  ) {
    return state;
  }
  return { ...state, resources };
}

/** Создаёт детерминированное стартовое состояние экономики M2. */
export function createInitialGameState(): GameState {
  const map = createDemoMap();
  const state: GameState = {
    tick: 0,
    map,
    units: [
      makeUnit(1, "dog_builder", "dogs", { x: 8, y: 4 }),
      makeUnit(2, "dog_builder", "dogs", { x: 8, y: 5 }),
    ],
    buildings: [makeBuilding(1, "dog_townhall", "dogs", { x: 3, y: 3 }, false)],
    resources: {
      dogs: { cookies: 300, materials: 200, supplyUsed: 0, supplyMax: 0 },
      cats: { cookies: 0, materials: 0, supplyUsed: 0, supplyMax: 0 },
    },
    fog: {
      dogs: createFogGrid(map.width, map.height),
      cats: createFogGrid(map.width, map.height),
    },
  };
  return refreshFog(withDerivedSupply(state));
}

export function getBuildingTiles(building: Building): Vec2[] {
  const definition = getBuildingDefinition(building.defId);
  if (!definition) {
    return [];
  }
  const tiles: Vec2[] = [];
  for (let y = building.pos.y; y < building.pos.y + definition.size.y; y += 1) {
    for (let x = building.pos.x; x < building.pos.x + definition.size.x; x += 1) {
      tiles.push({ x, y });
    }
  }
  return tiles;
}

export function getBuildingAt(state: GameState, pos: Vec2): Building | undefined {
  const tile = { x: Math.floor(pos.x), y: Math.floor(pos.y) };
  return state.buildings.find((building) =>
    getBuildingTiles(building).some((buildingTile) => buildingTile.x === tile.x && buildingTile.y === tile.y),
  );
}

function blockedBuildingTiles(state: GameState): Set<number> {
  const blocked = new Set<number>();
  for (const building of state.buildings) {
    for (const tile of getBuildingTiles(building)) {
      const index = tileIndex(state.map, tile.x, tile.y);
      if (index >= 0) {
        blocked.add(index);
      }
    }
  }
  return blocked;
}

function findPathInState(state: GameState, start: Vec2, goal: Vec2): Vec2[] {
  const startTile = { x: Math.round(start.x), y: Math.round(start.y) };
  return findPath(state.map, startTile, goal, blockedBuildingTiles(state));
}

function sameTile(a: Vec2, b: Vec2): boolean {
  return Math.round(a.x) === Math.round(b.x) && Math.round(a.y) === Math.round(b.y);
}

function movementFromPath(unit: Unit, destination: Vec2, path: Vec2[], order: UnitOrder | null): Unit {
  const atDestination =
    Math.abs(unit.pos.x - destination.x) <= 1e-10 && Math.abs(unit.pos.y - destination.y) <= 1e-10;
  if (path.length === 1 && atDestination) {
    return {
      ...unit,
      status: "idle",
      target: null,
      path: undefined,
      pathIndex: undefined,
      order,
    };
  }

  const needsCentering = path.length === 1 && !atDestination;
  return {
    ...unit,
    status: "moving",
    target: { ...destination },
    path: needsCentering ? [path[0], { ...destination }] : path,
    pathIndex: 1,
    order,
  };
}

function assignMovement(
  state: GameState,
  unit: Unit,
  target: Vec2,
  order: UnitOrder | null,
): Unit | null {
  const destination = { x: Math.floor(target.x), y: Math.floor(target.y) };
  if (!isWalkable(state.map, destination)) {
    return null;
  }
  const path = findPathInState(state, unit.pos, destination);
  if (path.length === 0) {
    return null;
  }
  return movementFromPath(unit, destination, path, order);
}

function replaceUnit(state: GameState, replacement: Unit): GameState {
  return {
    ...state,
    units: state.units.map((unit) => (unit.id === replacement.id ? replacement : unit)),
  };
}

function clearUnitOrder(unit: Unit): Unit {
  return {
    ...unit,
    status: unit.status === "moving" ? "moving" : "idle",
    order: null,
  };
}

function isActive(unit: Unit): boolean {
  return unit.status !== "tired" && unit.status !== "resting";
}

function isBuilder(unit: Unit): boolean {
  return getUnitDefinition(unit.defId)?.role === "builder";
}

function formationDestinations(state: GameState, target: Vec2, count: number): Vec2[] {
  const center = { x: Math.floor(target.x), y: Math.floor(target.y) };
  const blocked = blockedBuildingTiles(state);
  const destinations: Vec2[] = [];
  const seen = new Set<string>();

  const tryAdd = (pos: Vec2): void => {
    if (destinations.length >= count) {
      return;
    }
    const key = `${pos.x},${pos.y}`;
    const index = tileIndex(state.map, pos.x, pos.y);
    if (seen.has(key) || index < 0 || blocked.has(index) || !isWalkable(state.map, pos)) {
      return;
    }
    seen.add(key);
    destinations.push(pos);
  };

  tryAdd(center);
  for (let radius = 1; destinations.length < count && radius <= Math.max(4, count); radius += 1) {
    for (let y = center.y - radius; y <= center.y + radius; y += 1) {
      for (let x = center.x - radius; x <= center.x + radius; x += 1) {
        if (Math.max(Math.abs(x - center.x), Math.abs(y - center.y)) === radius) {
          tryAdd({ x, y });
        }
      }
    }
  }

  while (destinations.length < count) {
    destinations.push(center);
  }
  return destinations;
}

/** Отдаёт группе юнитов приказ идти к тайлу с простым строем без наложения целей. */
export function orderMoveGroup(state: GameState, unitIds: readonly number[], target: Vec2): GameState {
  const units = unitIds
    .map((id) => state.units.find((unit) => unit.id === id))
    .filter((unit): unit is Unit => Boolean(unit && isActive(unit)));
  if (units.length === 0) {
    return state;
  }

  const destinations = formationDestinations(state, target, units.length);
  let next = state;
  units.forEach((unit, index) => {
    const order: MoveOrder = { type: "move", target: destinations[index] };
    const moved = assignMovement(next, unit, destinations[index], order);
    if (moved) {
      next = replaceUnit(next, moved);
    }
  });
  return next;
}

/**
 * Отдаёт одному юниту приказ идти к тайлу.
 * Если цель недоступна, состояние возвращается без изменений.
 */
export function orderMove(state: GameState, unitId: number, target: Vec2): GameState {
  const unit = state.units.find((candidate) => candidate.id === unitId);
  if (!unit || !isActive(unit)) {
    return state;
  }
  const destination = { x: Math.floor(target.x), y: Math.floor(target.y) };
  if (!isWalkable(state.map, destination)) {
    return state;
  }
  const order: MoveOrder = { type: "move", target: destination };
  const moved = assignMovement(state, unit, destination, order);
  return moved ? replaceUnit(state, moved) : state;
}

/** Приказ строителям добывать ресурс на указанном тайле и носить его в ближайший склад. */
export function orderHarvest(state: GameState, unitIds: readonly number[], resourcePos: Vec2): GameState {
  const tilePos = { x: Math.floor(resourcePos.x), y: Math.floor(resourcePos.y) };
  const tile = getTile(state.map, tilePos);
  if (tile !== "cookies" && tile !== "materials") {
    return state;
  }

  let next = state;
  for (const unitId of unitIds) {
    const unit = next.units.find((candidate) => candidate.id === unitId);
    if (!unit || !isActive(unit) || !isBuilder(unit)) {
      continue;
    }
    const order: HarvestOrder = {
      type: "harvest",
      resourceType: tile,
      resourcePos: tilePos,
      phase: "toResource",
      gatherTicksRemaining: 0,
      dropOffId: null,
    };
    let moved: Unit | null = null;
    if (unit.cargo) {
      const dropOff = findNearestDropOff(next, unit.faction, unit.pos);
      if (dropOff) {
        moved = assignMovementToBuildingAdjacency(next, unit, dropOff, {
          ...order,
          phase: "toDropOff",
          dropOffId: dropOff.id,
        });
      }
    } else {
      moved = assignMovement(next, unit, tilePos, order);
    }
    if (moved) {
      next = replaceUnit(next, moved);
    }
  }
  return next;
}

function adjacentBuildingCandidates(building: Building): Vec2[] {
  const definition = getBuildingDefinition(building.defId);
  if (!definition) {
    return [];
  }
  const result: Vec2[] = [];
  const seen = new Set<string>();
  const add = (x: number, y: number): void => {
    const key = `${x},${y}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ x, y });
    }
  };

  for (let x = building.pos.x - 1; x <= building.pos.x + definition.size.x; x += 1) {
    add(x, building.pos.y - 1);
    add(x, building.pos.y + definition.size.y);
  }
  for (let y = building.pos.y; y < building.pos.y + definition.size.y; y += 1) {
    add(building.pos.x - 1, y);
    add(building.pos.x + definition.size.x, y);
  }
  return result;
}

export function isAdjacentToBuilding(pos: Vec2, building: Building): boolean {
  const definition = getBuildingDefinition(building.defId);
  if (!definition) {
    return false;
  }
  const x = Math.round(pos.x);
  const y = Math.round(pos.y);
  const inside =
    x >= building.pos.x &&
    x < building.pos.x + definition.size.x &&
    y >= building.pos.y &&
    y < building.pos.y + definition.size.y;
  const inRing =
    x >= building.pos.x - 1 &&
    x <= building.pos.x + definition.size.x &&
    y >= building.pos.y - 1 &&
    y <= building.pos.y + definition.size.y;
  return inRing && !inside;
}

function compareByDistanceThenTile(from: Vec2): (a: Vec2, b: Vec2) => number {
  return (a, b) => {
    const distanceA = Math.hypot(a.x - from.x, a.y - from.y);
    const distanceB = Math.hypot(b.x - from.x, b.y - from.y);
    if (distanceA !== distanceB) {
      return distanceA - distanceB;
    }
    if (a.y !== b.y) {
      return a.y - b.y;
    }
    return a.x - b.x;
  };
}

function assignMovementToBuildingAdjacency(
  state: GameState,
  unit: Unit,
  building: Building,
  order: UnitOrder,
): Unit | null {
  const blocked = blockedBuildingTiles(state);
  const candidates = adjacentBuildingCandidates(building)
    .filter((tile) => {
      const index = tileIndex(state.map, tile.x, tile.y);
      return index >= 0 && !blocked.has(index) && isWalkable(state.map, tile);
    })
    .sort(compareByDistanceThenTile(unit.pos));

  for (const candidate of candidates) {
    const path = findPathInState(state, unit.pos, candidate);
    if (path.length > 0) {
      return movementFromPath(unit, candidate, path, order);
    }
  }
  return null;
}

/** Приказ строителям подойти к недостроенному зданию и достроить его. */
export function orderConstruct(state: GameState, unitIds: readonly number[], buildingId: number): GameState {
  const building = state.buildings.find((candidate) => candidate.id === buildingId);
  if (!building || !building.underConstruction) {
    return state;
  }

  let next = state;
  for (const unitId of unitIds) {
    const unit = next.units.find((candidate) => candidate.id === unitId);
    if (!unit || !isActive(unit) || !isBuilder(unit) || unit.faction !== building.faction) {
      continue;
    }
    const order: ConstructOrder = { type: "construct", buildingId, phase: "toSite" };
    if (isAdjacentToBuilding(unit.pos, building)) {
      next = replaceUnit(next, {
        ...unit,
        status: "working",
        target: null,
        path: undefined,
        pathIndex: undefined,
        order: { ...order, phase: "constructing" },
      });
      continue;
    }
    const moved = assignMovementToBuildingAdjacency(next, unit, building, order);
    if (moved) {
      next = replaceUnit(next, moved);
    }
  }
  return next;
}

/** Контекстный приказ ПКМ: ресурс — добыча, недостроенное здание — постройка, иначе движение. */
export function orderContextCommand(state: GameState, unitIds: readonly number[], target: Vec2): GameState {
  const tilePos = { x: Math.floor(target.x), y: Math.floor(target.y) };
  const units = unitIds
    .map((id) => state.units.find((unit) => unit.id === id))
    .filter((unit): unit is Unit => Boolean(unit && isActive(unit)));
  if (units.length === 0) {
    return state;
  }

  const builders = units.filter((unit) => isBuilder(unit)).map((unit) => unit.id);
  const others = units.filter((unit) => !isBuilder(unit)).map((unit) => unit.id);
  const building = getBuildingAt(state, tilePos);
  const tile = getTile(state.map, tilePos);
  let next = state;

  if (building?.underConstruction && builders.length > 0) {
    next = orderConstruct(next, builders, building.id);
    return others.length > 0 ? orderMoveGroup(next, others, tilePos) : next;
  }
  if ((tile === "cookies" || tile === "materials") && builders.length > 0) {
    next = orderHarvest(next, builders, tilePos);
    return others.length > 0 ? orderMoveGroup(next, others, tilePos) : next;
  }
  return orderMoveGroup(next, units.map((unit) => unit.id), tilePos);
}

export type PlacementInvalidReason =
  | "unknown-building"
  | "wrong-faction"
  | "out-of-bounds"
  | "not-walkable"
  | "hidden"
  | "overlap"
  | "occupied"
  | "resource"
  | "not-enough-resources";

export interface PlacementValidation {
  valid: boolean;
  reason?: PlacementInvalidReason;
}

/** Проверяет возможность постановки здания по тайлам, туману, пересечениям и цене. */
export function validateBuildingPlacement(
  state: GameState,
  faction: Faction,
  buildingDefId: string,
  pos: Vec2,
): PlacementValidation {
  const definition = getBuildingDefinition(buildingDefId);
  if (!definition) {
    return { valid: false, reason: "unknown-building" };
  }
  if (definition.faction !== faction) {
    return { valid: false, reason: "wrong-faction" };
  }

  const origin = { x: Math.floor(pos.x), y: Math.floor(pos.y) };
  for (let y = origin.y; y < origin.y + definition.size.y; y += 1) {
    for (let x = origin.x; x < origin.x + definition.size.x; x += 1) {
      if (!inBounds(state.map, x, y)) {
        return { valid: false, reason: "out-of-bounds" };
      }
      if (!isWalkable(state.map, { x, y })) {
        return { valid: false, reason: "not-walkable" };
      }
      const tile = getTile(state.map, { x, y });
      if (tile === "cookies" || tile === "materials") {
        return { valid: false, reason: "resource" };
      }
      const index = tileIndex(state.map, x, y);
      if (state.fog[faction][index] === "hidden") {
        return { valid: false, reason: "hidden" };
      }
      if (getBuildingAt(state, { x, y })) {
        return { valid: false, reason: "overlap" };
      }
      if (state.units.some((unit) => sameTile(unit.pos, { x, y }))) {
        return { valid: false, reason: "occupied" };
      }
    }
  }

  const resources = state.resources[faction];
  if (resources.cookies < definition.cost.cookies || resources.materials < definition.cost.materials) {
    return { valid: false, reason: "not-enough-resources" };
  }
  return { valid: true };
}

function nextId(items: readonly { id: number }[]): number {
  return items.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

/**
 * Ставит здание за ресурсы с 1 HP и сразу отправляет выбранных строителей его достраивать.
 * При невалидной позиции состояние не меняется.
 */
export function placeBuilding(
  state: GameState,
  faction: Faction,
  buildingDefId: string,
  pos: Vec2,
  builderIds: readonly number[] = [],
): GameState {
  const validation = validateBuildingPlacement(state, faction, buildingDefId, pos);
  const definition = getBuildingDefinition(buildingDefId);
  if (!validation.valid || !definition) {
    return state;
  }

  const origin = { x: Math.floor(pos.x), y: Math.floor(pos.y) };
  const building = makeBuilding(nextId(state.buildings), buildingDefId, faction, origin, true);
  const next: GameState = {
    ...state,
    buildings: [...state.buildings, building],
    resources: {
      ...state.resources,
      [faction]: {
        ...state.resources[faction],
        cookies: state.resources[faction].cookies - definition.cost.cookies,
        materials: state.resources[faction].materials - definition.cost.materials,
      },
    },
  };
  return withDerivedSupply(orderConstruct(next, builderIds, building.id));
}

/** Ставит юнита в очередь найма здания, если хватает ресурсов и supply. */
export function queueUnitTraining(state: GameState, buildingId: number, unitDefId: string): GameState {
  const suppliedState = withDerivedSupply(state);
  const building = suppliedState.buildings.find((candidate) => candidate.id === buildingId);
  const unitDefinition = getUnitDefinition(unitDefId);
  if (!building || !unitDefinition || building.underConstruction) {
    return state;
  }
  const buildingDefinition = getBuildingDefinition(building.defId);
  if (
    !buildingDefinition ||
    building.faction !== unitDefinition.faction ||
    !buildingDefinition.canTrain.includes(unitDefId)
  ) {
    return state;
  }

  const resources = suppliedState.resources[building.faction];
  if (
    resources.cookies < unitDefinition.cost.cookies ||
    resources.materials < unitDefinition.cost.materials ||
    resources.supplyUsed + unitDefinition.supply > resources.supplyMax
  ) {
    return state;
  }

  const next: GameState = {
    ...suppliedState,
    buildings: suppliedState.buildings.map((candidate) =>
      candidate.id === buildingId
        ? {
            ...candidate,
            trainingQueue: [
              ...candidate.trainingQueue,
              { unitDefId, remainingTicks: unitDefinition.buildTimeTicks },
            ],
          }
        : candidate,
    ),
    resources: {
      ...suppliedState.resources,
      [building.faction]: {
        ...resources,
        cookies: resources.cookies - unitDefinition.cost.cookies,
        materials: resources.materials - unitDefinition.cost.materials,
      },
    },
  };
  return withDerivedSupply(next);
}

function findNearestDropOff(state: GameState, faction: Faction, from: Vec2): Building | undefined {
  return state.buildings
    .filter((building) => {
      if (building.faction !== faction || building.underConstruction) {
        return false;
      }
      return getBuildingDefinition(building.defId)?.isResourceDropOff === true;
    })
    .sort((a, b) => {
      const centerA = buildingCenter(a);
      const centerB = buildingCenter(b);
      const distanceA = Math.hypot(centerA.x - from.x, centerA.y - from.y);
      const distanceB = Math.hypot(centerB.x - from.x, centerB.y - from.y);
      if (distanceA !== distanceB) {
        return distanceA - distanceB;
      }
      return a.id - b.id;
    })[0];
}

function updateOrderOnly(state: GameState, unit: Unit, order: UnitOrder | null, status = unit.status): GameState {
  return replaceUnit(state, { ...unit, order, status });
}

function routeUnitToTile(
  state: GameState,
  unit: Unit,
  target: Vec2,
  order: UnitOrder,
): GameState {
  const moved = assignMovement(state, unit, target, order);
  if (!moved) {
    return replaceUnit(state, clearUnitOrder({ ...unit, status: "idle" }));
  }
  return replaceUnit(state, moved);
}

function routeUnitToBuilding(
  state: GameState,
  unit: Unit,
  building: Building,
  order: UnitOrder,
): GameState {
  const moved = assignMovementToBuildingAdjacency(state, unit, building, order);
  if (!moved) {
    return replaceUnit(state, clearUnitOrder({ ...unit, status: "idle" }));
  }
  return replaceUnit(state, moved);
}

function addCargoToResources(state: GameState, faction: Faction, cargoType: ResourceType, amount: number): GameState {
  return {
    ...state,
    resources: {
      ...state.resources,
      [faction]: {
        ...state.resources[faction],
        [cargoType]: state.resources[faction][cargoType] + amount,
      },
    },
  };
}

function processHarvestOrder(state: GameState, unit: Unit, order: HarvestOrder): GameState {
  const definition = getUnitDefinition(unit.defId);
  if (!definition || definition.gatherRate <= 0 || definition.carryCapacity <= 0) {
    return replaceUnit(state, clearUnitOrder({ ...unit, status: "idle" }));
  }

  if (order.phase === "toResource") {
    if (unit.status === "moving") {
      return state;
    }
    if (sameTile(unit.pos, order.resourcePos)) {
      const gatherTicks = Math.max(1, Math.ceil(definition.carryCapacity / definition.gatherRate));
      return replaceUnit(state, {
        ...unit,
        status: "working",
        target: null,
        path: undefined,
        pathIndex: undefined,
        order: { ...order, phase: "gathering", gatherTicksRemaining: gatherTicks },
      });
    }
    return routeUnitToTile(state, unit, order.resourcePos, order);
  }

  if (order.phase === "gathering") {
    if (unit.status === "moving") {
      return state;
    }
    const remainingTicks = order.gatherTicksRemaining - 1;
    if (remainingTicks > 0) {
      return updateOrderOnly(
        state,
        { ...unit, status: "working" },
        { ...order, gatherTicksRemaining: remainingTicks },
        "working",
      );
    }

    const cargo = { type: order.resourceType, amount: definition.carryCapacity };
    const carryingUnit = { ...unit, cargo, status: "idle" as const };
    const dropOff = findNearestDropOff(state, unit.faction, unit.pos);
    if (!dropOff) {
      return replaceUnit(state, clearUnitOrder(carryingUnit));
    }
    const nextOrder: HarvestOrder = { ...order, phase: "toDropOff", dropOffId: dropOff.id };
    return routeUnitToBuilding(state, carryingUnit, dropOff, nextOrder);
  }

  if (unit.status === "moving") {
    return state;
  }
  const dropOff = state.buildings.find((building) => building.id === order.dropOffId);
  if (!dropOff || dropOff.underConstruction) {
    return replaceUnit(state, clearUnitOrder({ ...unit, status: "idle" }));
  }
  if (!isAdjacentToBuilding(unit.pos, dropOff)) {
    return routeUnitToBuilding(state, unit, dropOff, order);
  }

  let next = unit.cargo
    ? addCargoToResources(state, unit.faction, unit.cargo.type, unit.cargo.amount)
    : state;
  const unloadedUnit = { ...unit, cargo: null, status: "idle" as const };
  const nextOrder: HarvestOrder = {
    ...order,
    phase: "toResource",
    gatherTicksRemaining: 0,
    dropOffId: null,
  };
  next = replaceUnit(next, unloadedUnit);
  return routeUnitToTile(next, unloadedUnit, order.resourcePos, nextOrder);
}

function completeBuildingIfReady(building: Building): Building {
  const definition = getBuildingDefinition(building.defId);
  if (!definition) {
    return building;
  }
  const complete = building.buildProgress >= 1 - 1e-9;
  if (!complete) {
    return {
      ...building,
      hp: Math.max(1, Math.floor(definition.maxHp * building.buildProgress)),
    };
  }
  return {
    ...building,
    hp: definition.maxHp,
    buildProgress: 1,
    underConstruction: false,
  };
}

function processConstructOrder(state: GameState, unit: Unit, order: ConstructOrder): GameState {
  const building = state.buildings.find((candidate) => candidate.id === order.buildingId);
  if (!building || !building.underConstruction) {
    return replaceUnit(state, clearUnitOrder({ ...unit, status: "idle" }));
  }

  if (order.phase === "toSite") {
    if (unit.status === "moving") {
      return state;
    }
    if (isAdjacentToBuilding(unit.pos, building)) {
      return replaceUnit(state, {
        ...unit,
        status: "working",
        target: null,
        path: undefined,
        pathIndex: undefined,
        order: { ...order, phase: "constructing" },
      });
    }
    return routeUnitToBuilding(state, unit, building, order);
  }

  if (!isAdjacentToBuilding(unit.pos, building)) {
    return routeUnitToBuilding(state, unit, building, { ...order, phase: "toSite" });
  }

  const definition = getBuildingDefinition(building.defId);
  if (!definition) {
    return replaceUnit(state, clearUnitOrder({ ...unit, status: "idle" }));
  }

  const progressed = completeBuildingIfReady({
    ...building,
    buildProgress: Math.min(1, building.buildProgress + 1 / definition.buildTimeTicks),
  });
  const completed = !progressed.underConstruction;
  const next: GameState = {
    ...state,
    buildings: state.buildings.map((candidate) => (candidate.id === building.id ? progressed : candidate)),
  };
  return replaceUnit(next, {
    ...unit,
    status: completed ? "idle" : "working",
    order: completed ? null : order,
  });
}

function processUnitOrder(state: GameState, unitId: number): GameState {
  const unit = state.units.find((candidate) => candidate.id === unitId);
  if (!unit?.order) {
    return state;
  }

  if (unit.order.type === "move") {
    return unit.status === "moving" ? state : updateOrderOnly(state, unit, null, "idle");
  }
  if (unit.order.type === "harvest") {
    return processHarvestOrder(state, unit, unit.order);
  }
  return processConstructOrder(state, unit, unit.order);
}

function finishMovement(unit: Unit, pos: Vec2): Unit {
  return {
    ...unit,
    pos: { ...pos },
    status: "idle",
    target: null,
    path: undefined,
    pathIndex: undefined,
  };
}

function isMovementBlocked(state: GameState, pos: Vec2, waypoint: Vec2, blocked: ReadonlySet<number>): boolean {
  const waypointIndex = tileIndex(state.map, waypoint.x, waypoint.y);
  if (waypointIndex >= 0 && blocked.has(waypointIndex)) {
    return true;
  }

  const currentTile = { x: Math.floor(pos.x), y: Math.floor(pos.y) };
  const dx = waypoint.x - currentTile.x;
  const dy = waypoint.y - currentTile.y;
  if (dx === 0 || dy === 0) {
    return false;
  }
  const horizontal = { x: currentTile.x + Math.sign(dx), y: currentTile.y };
  const vertical = { x: currentTile.x, y: currentTile.y + Math.sign(dy) };
  const horizontalIndex = tileIndex(state.map, horizontal.x, horizontal.y);
  const verticalIndex = tileIndex(state.map, vertical.x, vertical.y);
  return (
    (horizontalIndex >= 0 && blocked.has(horizontalIndex)) ||
    (verticalIndex >= 0 && blocked.has(verticalIndex))
  );
}

function rerouteAroundBuildings(state: GameState, unit: Unit): Unit {
  if (!unit.path || !unit.target) {
    return unit;
  }
  const blocked = blockedBuildingTiles(state);
  const waypoint = unit.path[unit.pathIndex ?? 1];
  if (!waypoint || !isMovementBlocked(state, unit.pos, waypoint, blocked)) {
    return unit;
  }

  const destination = { x: Math.floor(unit.target.x), y: Math.floor(unit.target.y) };
  const destinationIndex = tileIndex(state.map, destination.x, destination.y);
  if (destinationIndex >= 0 && blocked.has(destinationIndex)) {
    return finishMovement(unit, unit.pos);
  }

  const path = findPath(
    state.map,
    { x: Math.round(unit.pos.x), y: Math.round(unit.pos.y) },
    destination,
    blocked,
  );
  if (path.length === 0) {
    return finishMovement(unit, unit.pos);
  }
  return movementFromPath(unit, destination, path, unit.order);
}

function advanceUnit(state: GameState, unit: Unit): Unit {
  if (unit.status !== "moving" || !unit.path || unit.path.length === 0) {
    return unit;
  }

  const rerouted = rerouteAroundBuildings(state, unit);
  if (rerouted.status !== "moving" || !rerouted.path || rerouted.path.length === 0) {
    return rerouted;
  }

  const definition = getUnitDefinition(rerouted.defId);
  const speed = definition?.speed ?? 1;
  let remainingMove = speed * SECONDS_PER_TICK;
  let waypointIndex = rerouted.pathIndex ?? 1;
  let position = { ...rerouted.pos };

  while (remainingMove > 1e-10 && waypointIndex < rerouted.path.length) {
    const waypoint = rerouted.path[waypointIndex];
    const dx = waypoint.x - position.x;
    const dy = waypoint.y - position.y;
    const distance = Math.hypot(dx, dy);

    if (distance <= 1e-10) {
      waypointIndex += 1;
      continue;
    }

    if (remainingMove + 1e-10 < distance) {
      const ratio = remainingMove / distance;
      position = {
        x: position.x + dx * ratio,
        y: position.y + dy * ratio,
      };
      remainingMove = 0;
    } else {
      remainingMove -= distance;
      position = { ...waypoint };
      waypointIndex += 1;
    }
  }

  if (waypointIndex < rerouted.path.length) {
    return {
      ...rerouted,
      pos: position,
      status: "moving",
      pathIndex: waypointIndex,
    };
  }

  return finishMovement(rerouted, position);
}

function spawnCandidates(building: Building): Vec2[] {
  return adjacentBuildingCandidates(building).sort(compareByDistanceThenTile(buildingCenter(building)));
}

function findSpawnTile(state: GameState, building: Building): Vec2 | null {
  const blocked = blockedBuildingTiles(state);
  for (const candidate of spawnCandidates(building)) {
    const index = tileIndex(state.map, candidate.x, candidate.y);
    const occupiedByUnit = state.units.some((unit) => sameTile(unit.pos, candidate));
    if (index >= 0 && !blocked.has(index) && isWalkable(state.map, candidate) && !occupiedByUnit) {
      return candidate;
    }
  }
  return null;
}

function advanceTraining(state: GameState): GameState {
  let units = [...state.units];
  let changed = false;
  const buildings = state.buildings.map((building) => {
    if (building.underConstruction || building.trainingQueue.length === 0) {
      return building;
    }

    const [job, ...rest] = building.trainingQueue;
    const remainingTicks = job.remainingTicks - 1;
    changed = true;
    if (remainingTicks > 0) {
      return {
        ...building,
        trainingQueue: [{ ...job, remainingTicks }, ...rest],
      };
    }

    const spawnState: GameState = { ...state, units };
    const spawnTile = findSpawnTile(spawnState, building);
    if (!spawnTile) {
      return {
        ...building,
        trainingQueue: [{ ...job, remainingTicks: 0 }, ...rest],
      };
    }

    const unit = makeUnit(nextId(units), job.unitDefId, building.faction, spawnTile);
    units = [...units, unit];
    return { ...building, trainingQueue: rest };
  });

  return changed ? { ...state, units, buildings } : state;
}

function processOrders(state: GameState): GameState {
  let next = state;
  for (const unit of state.units) {
    next = processUnitOrder(next, unit.id);
  }
  return next;
}

/** Детерминированно продвигает симуляцию ровно на один тик (1/20 секунды). */
export function step(state: GameState): GameState {
  const advanced: GameState = {
    ...state,
    tick: state.tick + 1,
    units: state.units.map((unit) => advanceUnit(state, unit)),
  };
  let next = processOrders(advanced);
  next = advanceTraining(next);
  next = withDerivedSupply(next);
  return refreshFog(next);
}
