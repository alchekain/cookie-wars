import buildingsJson from "../data/buildings.json";
import unitsJson from "../data/units.json";
import { createFogGrid, updateFog, type VisionSource } from "./fog";
import { createDemoMap, getTile, inBounds, isWalkable, tileIndex } from "./map";
import { findPath } from "./pathfinding";
import type {
  AttackOrder,
  Building,
  BuildingDef,
  ConstructOrder,
  Faction,
  GameState,
  HarvestOrder,
  MoveOrder,
  PlayerResources,
  Projectile,
  ResourceType,
  RestOrder,
  Trap,
  Unit,
  UnitDef,
  UnitOrder,
  Vec2,
} from "./types";

export const TICKS_PER_SECOND = 20;
export const SECONDS_PER_TICK = 1 / TICKS_PER_SECOND;
export const UNIT_ATTACK_COOLDOWN_TICKS = 20;
export const AUTO_ATTACK_RANGE = 6;
export const HEALER_COOLDOWN_TICKS = 20;
export const HEALER_RANGE = 4;
export const TRICKSTER_COOLDOWN_TICKS = 160;
export const TRICKSTER_RANGE = 5;
export const TRAP_DURATION_TICKS = 400;
export const TRAP_SLOW_TICKS = 100;
export const COLLAPSE_DURATION_TICKS = 200;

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
    .filter((building) => building.faction === faction && !building.collapsed)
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

export function makeUnit(id: number, defId: string, faction: Faction, pos: Vec2): Unit {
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
    attackCooldownTicks: 0,
    abilityCooldownTicks: 0,
    slowUntilTick: 0,
    slowMultiplier: 1,
  };
}

export function makeBuilding(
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
    attackCooldownTicks: 0,
    collapsed: false,
    collapseTicksRemaining: 0,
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
    if (!building.underConstruction && !building.collapsed) {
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

/** Пересчитывает supply и туман войны для вручную собранного состояния. */
export function finalizeGameState(state: GameState): GameState {
  return refreshFog(withDerivedSupply(state));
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
    projectiles: [],
    traps: [],
    combatStats: {
      dogs: { tiredEnemyUnits: 0, collapsedEnemyBuildings: 0 },
      cats: { tiredEnemyUnits: 0, collapsedEnemyBuildings: 0 },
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
  maxDistanceToBuilding?: number,
): Unit | null {
  const blocked = blockedBuildingTiles(state);
  const candidates = adjacentBuildingCandidates(building)
    .filter((tile) => {
      const index = tileIndex(state.map, tile.x, tile.y);
      return (
        index >= 0 &&
        !blocked.has(index) &&
        isWalkable(state.map, tile) &&
        (maxDistanceToBuilding === undefined || distanceToBuilding(tile, building) <= maxDistanceToBuilding + 1e-9)
      );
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

function distanceBetween(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function distanceToBuilding(pos: Vec2, building: Building): number {
  const definition = getBuildingDefinition(building.defId);
  if (!definition) {
    return Number.POSITIVE_INFINITY;
  }
  const minX = building.pos.x;
  const maxX = building.pos.x + definition.size.x - 1;
  const minY = building.pos.y;
  const maxY = building.pos.y + definition.size.y - 1;
  const closestX = Math.max(minX, Math.min(maxX, pos.x));
  const closestY = Math.max(minY, Math.min(maxY, pos.y));
  return Math.hypot(pos.x - closestX, pos.y - closestY);
}

function isTargetableUnit(unit: Unit): boolean {
  return unit.hp > 0 && unit.status !== "tired" && unit.status !== "resting";
}

function isTargetableBuilding(building: Building): boolean {
  return !building.collapsed;
}

interface AttackTargetInfo {
  pos: Vec2;
  distance: number;
}

function getAttackTargetInfo(
  state: GameState,
  faction: Faction,
  targetKind: "unit" | "building",
  targetId: number,
  from: Vec2,
): AttackTargetInfo | null {
  if (targetKind === "unit") {
    const target = state.units.find((unit) => unit.id === targetId);
    if (!target || target.faction === faction || !isTargetableUnit(target)) {
      return null;
    }
    return { pos: target.pos, distance: distanceBetween(from, target.pos) };
  }

  const target = state.buildings.find((building) => building.id === targetId);
  if (!target || target.faction === faction || !isTargetableBuilding(target)) {
    return null;
  }
  return { pos: buildingCenter(target), distance: distanceToBuilding(from, target) };
}

/** Приказ боевым юнитам дружелюбно обстрелять мягкими снарядами цель противника. */
export function orderAttack(
  state: GameState,
  unitIds: readonly number[],
  targetKind: "unit" | "building",
  targetId: number,
): GameState {
  let next = state;
  for (const unitId of unitIds) {
    const unit = next.units.find((candidate) => candidate.id === unitId);
    const definition = unit ? getUnitDefinition(unit.defId) : undefined;
    if (!unit || !definition || definition.attack <= 0 || !isActive(unit)) {
      continue;
    }
    const targetInfo = getAttackTargetInfo(next, unit.faction, targetKind, targetId, unit.pos);
    if (!targetInfo) {
      continue;
    }

    const order: AttackOrder = { type: "attack", targetKind, targetId };
    if (targetInfo.distance <= definition.attackRange + 1e-9) {
      next = replaceUnit(next, {
        ...unit,
        status: "idle",
        target: null,
        path: undefined,
        pathIndex: undefined,
        order,
      });
      continue;
    }

    let moved: Unit | null = null;
    if (targetKind === "building") {
      const target = next.buildings.find((building) => building.id === targetId);
      moved = target ? assignMovementToBuildingAdjacency(next, unit, target, order, definition.attackRange) : null;
    } else {
      moved = assignMovement(next, unit, targetInfo.pos, order);
    }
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
  const attackers = units
    .filter((unit) => (getUnitDefinition(unit.defId)?.attack ?? 0) > 0)
    .map((unit) => unit.id);
  const building = getBuildingAt(state, tilePos);
  const tile = getTile(state.map, tilePos);
  const enemyUnit = state.units.find(
    (candidate) =>
      units.some(
        (unit) =>
          unit.faction !== candidate.faction &&
          state.fog[unit.faction][tileIndex(state.map, tilePos.x, tilePos.y)] === "visible",
      ) &&
      isTargetableUnit(candidate) &&
      Math.floor(candidate.pos.x + 0.5) === tilePos.x &&
      Math.floor(candidate.pos.y + 0.5) === tilePos.y,
  );
  let next = state;

  if (enemyUnit && attackers.length > 0) {
    next = orderAttack(next, attackers, "unit", enemyUnit.id);
    const passive = units
      .filter((unit) => !attackers.includes(unit.id))
      .map((unit) => unit.id);
    return passive.length > 0 ? orderMoveGroup(next, passive, tilePos) : next;
  }
  if (
    building &&
    units.some(
      (unit) =>
        unit.faction !== building.faction &&
        state.fog[unit.faction][tileIndex(state.map, tilePos.x, tilePos.y)] !== "hidden",
    ) &&
    attackers.length > 0
  ) {
    next = orderAttack(next, attackers, "building", building.id);
    const passive = units
      .filter((unit) => !attackers.includes(unit.id))
      .map((unit) => unit.id);
    return passive.length > 0 ? orderMoveGroup(next, passive, tilePos) : next;
  }
  if (building?.underConstruction && builders.length > 0 && units.some((unit) => unit.faction === building.faction)) {
    next = orderConstruct(next, builders, building.id);
    const others = units.filter((unit) => !isBuilder(unit)).map((unit) => unit.id);
    return others.length > 0 ? orderMoveGroup(next, others, tilePos) : next;
  }
  if ((tile === "cookies" || tile === "materials") && builders.length > 0) {
    next = orderHarvest(next, builders, tilePos);
    const others = units.filter((unit) => !isBuilder(unit)).map((unit) => unit.id);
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
  if (!building || !unitDefinition || building.underConstruction || building.collapsed) {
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
      if (building.faction !== faction || building.underConstruction || building.collapsed) {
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
  const effectiveGatherRate = definition ? definition.gatherRate * (unit.gatherRateMultiplier ?? 1) : 0;
  if (!definition || effectiveGatherRate <= 0 || definition.carryCapacity <= 0) {
    return replaceUnit(state, clearUnitOrder({ ...unit, status: "idle" }));
  }

  if (order.phase === "toResource") {
    if (unit.status === "moving") {
      return state;
    }
    if (sameTile(unit.pos, order.resourcePos)) {
      const gatherTicks = Math.max(1, Math.ceil(definition.carryCapacity / effectiveGatherRate));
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
  if (!building || !building.underConstruction || building.collapsed) {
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

function spawnProjectile(
  state: GameState,
  faction: Faction,
  source: Vec2,
  target: Vec2,
  targetKind: "unit" | "building",
  targetId: number,
  damage: number,
): GameState {
  const projectile: Projectile = {
    id: nextId(state.projectiles),
    faction,
    source: { ...source },
    target: { ...target },
    targetKind,
    targetId,
    createdTick: state.tick,
    impactTick: state.tick + Math.max(3, Math.ceil(distanceBetween(source, target) * 2)),
    damage,
  };
  return { ...state, projectiles: [...state.projectiles, projectile] };
}

function incrementCombatStat(
  state: GameState,
  faction: Faction,
  key: "tiredEnemyUnits" | "collapsedEnemyBuildings",
): GameState {
  return {
    ...state,
    combatStats: {
      ...state.combatStats,
      [faction]: {
        ...state.combatStats[faction],
        [key]: state.combatStats[faction][key] + 1,
      },
    },
  };
}

function applyDamageToUnit(state: GameState, target: Unit, rawDamage: number, attackerFaction: Faction): GameState {
  const definition = getUnitDefinition(target.defId);
  const damage = Math.max(1, rawDamage - (definition?.armor ?? 0));
  const hp = target.hp - damage;
  if (hp > 0) {
    return replaceUnit(state, { ...target, hp });
  }

  const tiredState = incrementCombatStat(state, attackerFaction, "tiredEnemyUnits");
  return replaceUnit(tiredState, {
    ...target,
    hp: 0,
    status: "tired",
    target: null,
    path: undefined,
    pathIndex: undefined,
    cargo: null,
    order: null,
    attackCooldownTicks: 0,
    abilityCooldownTicks: 0,
  });
}

function applyDamageToBuilding(state: GameState, target: Building, damage: number, attackerFaction: Faction): GameState {
  const hp = target.hp - damage;
  const damaged: Building =
    hp > 0
      ? { ...target, hp }
      : {
          ...target,
          hp: 0,
          collapsed: true,
          collapseTicksRemaining: COLLAPSE_DURATION_TICKS,
          trainingQueue: [],
        };
  const next = hp > 0 ? state : incrementCombatStat(state, attackerFaction, "collapsedEnemyBuildings");
  return {
    ...next,
    buildings: next.buildings.map((building) => (building.id === target.id ? damaged : building)),
  };
}

function applyProjectileImpact(state: GameState, projectile: Projectile): GameState {
  if (projectile.targetKind === "unit") {
    const target = state.units.find((unit) => unit.id === projectile.targetId);
    if (!target || target.faction === projectile.faction || !isTargetableUnit(target)) {
      return state;
    }
    return applyDamageToUnit(state, target, projectile.damage, projectile.faction);
  }

  const target = state.buildings.find((building) => building.id === projectile.targetId);
  if (!target || target.faction === projectile.faction || !isTargetableBuilding(target)) {
    return state;
  }
  return applyDamageToBuilding(state, target, projectile.damage, projectile.faction);
}

function advanceProjectiles(state: GameState): GameState {
  let next = state;
  const survivors: Projectile[] = [];
  for (const projectile of state.projectiles) {
    if (projectile.impactTick > state.tick) {
      survivors.push(projectile);
    } else {
      next = applyProjectileImpact(next, projectile);
    }
  }
  return { ...next, projectiles: survivors };
}

function processAttackOrder(state: GameState, unit: Unit, order: AttackOrder): GameState {
  const definition = getUnitDefinition(unit.defId);
  if (!definition || definition.attack <= 0) {
    return replaceUnit(state, clearUnitOrder({ ...unit, status: "idle" }));
  }
  const targetInfo = getAttackTargetInfo(state, unit.faction, order.targetKind, order.targetId, unit.pos);
  if (!targetInfo) {
    return replaceUnit(state, clearUnitOrder({ ...unit, status: "idle" }));
  }

  if (targetInfo.distance <= definition.attackRange + 1e-9) {
    const stopped: Unit = {
      ...unit,
      status: "idle",
      target: null,
      path: undefined,
      pathIndex: undefined,
      order,
    };
    let next = replaceUnit(state, stopped);
    if (unit.attackCooldownTicks <= 0) {
      next = spawnProjectile(
        next,
        unit.faction,
        unit.pos,
        targetInfo.pos,
        order.targetKind,
        order.targetId,
        definition.attack,
      );
      next = replaceUnit(next, { ...stopped, attackCooldownTicks: UNIT_ATTACK_COOLDOWN_TICKS });
    }
    return next;
  }

  if (unit.status === "moving") {
    return state;
  }
  if (order.targetKind === "building") {
    const target = state.buildings.find((building) => building.id === order.targetId);
    if (!target) {
      return state;
    }
    const moved = assignMovementToBuildingAdjacency(state, unit, target, order, definition.attackRange);
    return moved ? replaceUnit(state, moved) : replaceUnit(state, clearUnitOrder({ ...unit, status: "idle" }));
  }
  return routeUnitToTile(state, unit, targetInfo.pos, order);
}

function nearestEnemyUnit(state: GameState, unit: Unit, maxDistance: number): Unit | undefined {
  return state.units
    .filter(
      (candidate) =>
        candidate.faction !== unit.faction &&
        isTargetableUnit(candidate) &&
        distanceBetween(unit.pos, candidate.pos) <= maxDistance + 1e-9,
    )
    .sort((a, b) => {
      const distanceA = distanceBetween(unit.pos, a.pos);
      const distanceB = distanceBetween(unit.pos, b.pos);
      return distanceA === distanceB ? a.id - b.id : distanceA - distanceB;
    })[0];
}

function nearestEnemyBuilding(state: GameState, unit: Unit, maxDistance: number): Building | undefined {
  return state.buildings
    .filter(
      (candidate) =>
        candidate.faction !== unit.faction &&
        isTargetableBuilding(candidate) &&
        distanceToBuilding(unit.pos, candidate) <= maxDistance + 1e-9,
    )
    .sort((a, b) => {
      const distanceA = distanceToBuilding(unit.pos, a);
      const distanceB = distanceToBuilding(unit.pos, b);
      return distanceA === distanceB ? a.id - b.id : distanceA - distanceB;
    })[0];
}

function processAutoAcquisition(state: GameState): GameState {
  let next = state;
  for (const sourceUnit of state.units) {
    const unit = next.units.find((candidate) => candidate.id === sourceUnit.id);
    const definition = unit ? getUnitDefinition(unit.defId) : undefined;
    if (!unit || !definition || definition.attack <= 0 || !isActive(unit) || unit.order) {
      continue;
    }

    const enemyUnit = nearestEnemyUnit(next, unit, AUTO_ATTACK_RANGE);
    if (enemyUnit) {
      next = orderAttack(next, [unit.id], "unit", enemyUnit.id);
      continue;
    }
    const enemyBuilding = nearestEnemyBuilding(next, unit, AUTO_ATTACK_RANGE);
    if (enemyBuilding) {
      next = orderAttack(next, [unit.id], "building", enemyBuilding.id);
    }
  }
  return next;
}

function findNearestRestBuilding(state: GameState, faction: Faction, from: Vec2): Building | undefined {
  return state.buildings
    .filter((building) => {
      if (building.faction !== faction || building.underConstruction || building.collapsed) {
        return false;
      }
      const kind = getBuildingDefinition(building.defId)?.kind;
      return kind === "house" || kind === "townhall";
    })
    .sort((a, b) => {
      const distanceA = distanceBetween(buildingCenter(a), from);
      const distanceB = distanceBetween(buildingCenter(b), from);
      return distanceA === distanceB ? a.id - b.id : distanceA - distanceB;
    })[0];
}

function processRestOrder(state: GameState, unit: Unit, order: RestOrder): GameState {
  const definition = getUnitDefinition(unit.defId);
  if (!definition) {
    return replaceUnit(state, { ...unit, order: null, status: "idle" });
  }
  if (unit.hp >= definition.maxHp) {
    return replaceUnit(state, { ...unit, hp: definition.maxHp, status: "idle", order: null });
  }

  if (order.phase === "recovering") {
    const hp = Math.min(definition.maxHp, unit.hp + 1);
    return replaceUnit(state, {
      ...unit,
      hp,
      status: hp >= definition.maxHp ? "idle" : "resting",
      order: hp >= definition.maxHp ? null : order,
    });
  }

  const home = order.homeId === null ? undefined : state.buildings.find((building) => building.id === order.homeId);
  if (unit.path && unit.target) {
    return state;
  }
  if (home && !home.collapsed && !home.underConstruction && isAdjacentToBuilding(unit.pos, home)) {
    return replaceUnit(state, {
      ...unit,
      status: "resting",
      target: null,
      path: undefined,
      pathIndex: undefined,
      order: { ...order, phase: "recovering" },
    });
  }
  if (home && !home.collapsed && !home.underConstruction) {
    const moved = assignMovementToBuildingAdjacency(state, unit, home, order);
    if (moved) {
      return replaceUnit(state, { ...moved, status: "tired" });
    }
  }
  return replaceUnit(state, {
    ...unit,
    status: "resting",
    order: { type: "rest", homeId: null, phase: "recovering" },
  });
}

function processTiredUnits(state: GameState): GameState {
  let next = state;
  for (const sourceUnit of state.units) {
    const unit = next.units.find((candidate) => candidate.id === sourceUnit.id);
    if (!unit || unit.hp > 0 || unit.status !== "tired" || unit.order?.type === "rest") {
      continue;
    }

    const home = findNearestRestBuilding(next, unit.faction, unit.pos);
    const order: RestOrder = { type: "rest", homeId: home?.id ?? null, phase: "toHome" };
    if (home && isAdjacentToBuilding(unit.pos, home)) {
      next = replaceUnit(next, { ...unit, status: "resting", order: { ...order, phase: "recovering" } });
      continue;
    }
    if (home) {
      const moved = assignMovementToBuildingAdjacency(next, unit, home, order);
      if (moved) {
        next = replaceUnit(next, { ...moved, status: "tired" });
        continue;
      }
    }
    next = replaceUnit(next, { ...unit, status: "resting", order: { ...order, phase: "recovering" } });
  }
  return next;
}

function processHealers(state: GameState): GameState {
  let next = state;
  for (const sourceHealer of state.units) {
    const healer = next.units.find((candidate) => candidate.id === sourceHealer.id);
    const definition = healer ? getUnitDefinition(healer.defId) : undefined;
    if (
      !healer ||
      !definition ||
      definition.role !== "healer" ||
      definition.healPower <= 0 ||
      !isActive(healer) ||
      healer.abilityCooldownTicks > 0
    ) {
      continue;
    }

    const patient = next.units
      .filter((candidate) => {
        if (candidate.faction !== healer.faction || candidate.hp <= 0) {
          return false;
        }
        const candidateDefinition = getUnitDefinition(candidate.defId);
        return (
          candidate.hp < (candidateDefinition?.maxHp ?? candidate.hp) &&
          distanceBetween(healer.pos, candidate.pos) <= HEALER_RANGE + 1e-9
        );
      })
      .sort((a, b) => {
        const maxA = getUnitDefinition(a.defId)?.maxHp ?? 1;
        const maxB = getUnitDefinition(b.defId)?.maxHp ?? 1;
        const ratioA = a.hp / maxA;
        const ratioB = b.hp / maxB;
        return ratioA === ratioB ? a.id - b.id : ratioA - ratioB;
      })[0];
    if (!patient) {
      continue;
    }

    const patientDefinition = getUnitDefinition(patient.defId);
    const healed = {
      ...patient,
      hp: Math.min(patientDefinition?.maxHp ?? patient.hp, patient.hp + definition.healPower),
    };
    next = replaceUnit(next, healed);
    const updatedHealer = next.units.find((candidate) => candidate.id === healer.id);
    if (updatedHealer) {
      next = replaceUnit(next, { ...updatedHealer, abilityCooldownTicks: HEALER_COOLDOWN_TICKS });
    }
  }
  return next;
}

function trapPlacementValid(state: GameState, pos: Vec2): boolean {
  const tile = { x: Math.round(pos.x), y: Math.round(pos.y) };
  const index = tileIndex(state.map, tile.x, tile.y);
  return index >= 0 && isWalkable(state.map, tile) && !blockedBuildingTiles(state).has(index);
}

function chooseTrapPosition(state: GameState, trickster: Unit, enemy: Unit): Vec2 | null {
  const midpoint = {
    x: Math.round((trickster.pos.x + enemy.pos.x) / 2),
    y: Math.round((trickster.pos.y + enemy.pos.y) / 2),
  };
  const candidates = [
    midpoint,
    { x: Math.floor(enemy.pos.x), y: Math.floor(enemy.pos.y) },
    { x: Math.round(trickster.pos.x), y: Math.round(trickster.pos.y) },
  ];
  for (const candidate of candidates) {
    if (
      trapPlacementValid(state, candidate) &&
      !state.traps.some((trap) => sameTile(trap.pos, candidate))
    ) {
      return candidate;
    }
  }
  return null;
}

function processTricksters(state: GameState): GameState {
  let next = state;
  for (const sourceTrickster of state.units) {
    const trickster = next.units.find((candidate) => candidate.id === sourceTrickster.id);
    const definition = trickster ? getUnitDefinition(trickster.defId) : undefined;
    if (
      !trickster ||
      !definition ||
      definition.role !== "trickster" ||
      !isActive(trickster) ||
      trickster.abilityCooldownTicks > 0
    ) {
      continue;
    }

    const enemy = nearestEnemyUnit(next, trickster, TRICKSTER_RANGE);
    if (!enemy) {
      continue;
    }
    const trapPos = chooseTrapPosition(next, trickster, enemy);
    if (!trapPos) {
      continue;
    }

    const trap: Trap = {
      id: nextId(next.traps),
      faction: trickster.faction,
      pos: trapPos,
      remainingTicks: TRAP_DURATION_TICKS,
      slowTicks: TRAP_SLOW_TICKS,
      slowMultiplier: 0.5,
    };
    next = { ...next, traps: [...next.traps, trap] };
    const updatedTrickster = next.units.find((candidate) => candidate.id === trickster.id);
    if (updatedTrickster) {
      next = replaceUnit(next, { ...updatedTrickster, abilityCooldownTicks: TRICKSTER_COOLDOWN_TICKS });
    }
  }
  return next;
}

function processTraps(state: GameState): GameState {
  const units = [...state.units];
  const remainingTraps: Trap[] = [];

  for (const trap of state.traps) {
    const victimIndex = units.findIndex(
      (unit) => unit.faction !== trap.faction && isTargetableUnit(unit) && sameTile(unit.pos, trap.pos),
    );
    if (victimIndex >= 0) {
      const victim = units[victimIndex];
      units[victimIndex] = {
        ...victim,
        slowUntilTick: state.tick + trap.slowTicks,
        slowMultiplier: trap.slowMultiplier,
      };
      continue;
    }
    if (trap.remainingTicks > 1) {
      remainingTraps.push({ ...trap, remainingTicks: trap.remainingTicks - 1 });
    }
  }

  return { ...state, units, traps: remainingTraps };
}

function processTowers(state: GameState): GameState {
  let next = state;
  for (const sourceBuilding of state.buildings) {
    const building = next.buildings.find((candidate) => candidate.id === sourceBuilding.id);
    const definition = building ? getBuildingDefinition(building.defId) : undefined;
    if (
      !building ||
      !definition ||
      definition.attack <= 0 ||
      building.underConstruction ||
      building.collapsed ||
      building.attackCooldownTicks > 0
    ) {
      continue;
    }

    const target = next.units
      .filter(
        (unit) =>
          unit.faction !== building.faction &&
          isTargetableUnit(unit) &&
          distanceToBuilding(unit.pos, building) <= definition.attackRange + 1e-9,
      )
      .sort((a, b) => {
        const distanceA = distanceToBuilding(a.pos, building);
        const distanceB = distanceToBuilding(b.pos, building);
        return distanceA === distanceB ? a.id - b.id : distanceA - distanceB;
      })[0];
    if (!target) {
      continue;
    }

    next = spawnProjectile(
      next,
      building.faction,
      buildingCenter(building),
      target.pos,
      "unit",
      target.id,
      definition.attack,
    );
    next = {
      ...next,
      buildings: next.buildings.map((candidate) =>
        candidate.id === building.id
          ? { ...candidate, attackCooldownTicks: definition.attackCooldownTicks }
          : candidate,
      ),
    };
  }
  return next;
}

function advanceCollapsedBuildings(state: GameState): GameState {
  let changed = false;
  const buildings = state.buildings.flatMap((building) => {
    if (!building.collapsed) {
      return [building];
    }
    changed = true;
    if (building.collapseTicksRemaining <= 1) {
      return [];
    }
    return [{ ...building, collapseTicksRemaining: building.collapseTicksRemaining - 1 }];
  });
  return changed ? { ...state, buildings } : state;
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
  if (unit.order.type === "attack") {
    return processAttackOrder(state, unit, unit.order);
  }
  if (unit.order.type === "rest") {
    return processRestOrder(state, unit, unit.order);
  }
  return processConstructOrder(state, unit, unit.order);
}

function finishMovement(unit: Unit, pos: Vec2): Unit {
  return {
    ...unit,
    pos: { ...pos },
    status: unit.order?.type === "rest" ? "tired" : "idle",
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
  const restingHome = unit.status === "tired" && unit.order?.type === "rest";
  if ((unit.status !== "moving" && !restingHome) || !unit.path || unit.path.length === 0) {
    return unit;
  }

  const reroutedBase = rerouteAroundBuildings(state, unit);
  const rerouted = restingHome && reroutedBase.status === "moving" ? { ...reroutedBase, status: "tired" as const } : reroutedBase;
  if ((rerouted.status !== "moving" && rerouted.status !== "tired") || !rerouted.path || rerouted.path.length === 0) {
    return rerouted;
  }

  const definition = getUnitDefinition(rerouted.defId);
  const slowMultiplier = rerouted.slowUntilTick > state.tick ? rerouted.slowMultiplier : 1;
  const speed = (definition?.speed ?? 1) * slowMultiplier;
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
      status: rerouted.order?.type === "rest" ? "tired" : "moving",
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
    if (building.underConstruction || building.collapsed || building.trainingQueue.length === 0) {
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
  const movedState: GameState = {
    ...state,
    tick: state.tick + 1,
    units: state.units.map((unit) => ({
      ...unit,
      attackCooldownTicks: Math.max(0, unit.attackCooldownTicks - 1),
      abilityCooldownTicks: Math.max(0, unit.abilityCooldownTicks - 1),
    })),
    buildings: state.buildings.map((building) => ({
      ...building,
      attackCooldownTicks: Math.max(0, building.attackCooldownTicks - 1),
    })),
  };
  const advanced: GameState = {
    ...movedState,
    units: movedState.units.map((unit) => advanceUnit(movedState, unit)),
  };
  let next = processOrders(advanced);
  next = processAutoAcquisition(next);
  next = processHealers(next);
  next = processTricksters(next);
  next = processTraps(next);
  next = processTowers(next);
  next = advanceProjectiles(next);
  next = processTiredUnits(next);
  next = advanceCollapsedBuildings(next);
  next = advanceTraining(next);
  next = withDerivedSupply(next);
  return refreshFog(next);
}
