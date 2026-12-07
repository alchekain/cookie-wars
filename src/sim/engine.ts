import unitsJson from "../data/units.json";
import { createFogGrid, updateFog, type VisionSource } from "./fog";
import { createDemoMap, isWalkable } from "./map";
import { findPath } from "./pathfinding";
import type { Faction, GameState, Unit, UnitDef, Vec2 } from "./types";

export const TICKS_PER_SECOND = 20;
export const SECONDS_PER_TICK = 1 / TICKS_PER_SECOND;

const unitDefinitions = new Map<string, UnitDef>(
  (unitsJson as unknown as UnitDef[]).map((definition) => [definition.id, definition]),
);

export function getUnitDefinition(defId: string): UnitDef | undefined {
  return unitDefinitions.get(defId);
}

function visionRadiusForUnit(unit: Unit): number {
  const definition = getUnitDefinition(unit.defId);
  return definition?.role === "scout" ? 8 : 5;
}

function collectVisionSources(state: GameState, faction: Faction): VisionSource[] {
  const unitSources = state.units
    .filter((unit) => unit.faction === faction)
    .map((unit) => ({ pos: unit.pos, radius: visionRadiusForUnit(unit) }));
  const buildingSources = state.buildings
    .filter((building) => building.faction === faction)
    .map((building) => ({ pos: building.pos, radius: 5 }));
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
  };
}

/** Создаёт детерминированное стартовое состояние визуального теста M1. */
export function createInitialGameState(): GameState {
  const map = createDemoMap();
  const [dogsStart, catsStart] = map.startPositions;
  const state: GameState = {
    tick: 0,
    map,
    units: [
      makeUnit(1, "dog_scout", "dogs", dogsStart),
      makeUnit(2, "cat_scout", "cats", catsStart),
    ],
    buildings: [],
    resources: {
      dogs: { cookies: 0, materials: 0 },
      cats: { cookies: 0, materials: 0 },
    },
    fog: {
      dogs: createFogGrid(map.width, map.height),
      cats: createFogGrid(map.width, map.height),
    },
  };
  return refreshFog(state);
}

/**
 * Отдаёт демонстрационному юниту приказ идти к тайлу.
 * Если цель недоступна, состояние возвращается без изменений.
 */
export function orderMove(state: GameState, unitId: number, target: Vec2): GameState {
  const unit = state.units.find((candidate) => candidate.id === unitId);
  if (!unit || unit.status === "tired" || unit.status === "resting") {
    return state;
  }

  const destination = { x: Math.floor(target.x), y: Math.floor(target.y) };
  if (!isWalkable(state.map, destination)) {
    return state;
  }

  const start = { x: Math.round(unit.pos.x), y: Math.round(unit.pos.y) };
  const path = findPath(state.map, start, destination);
  if (path.length === 0) {
    return state;
  }

  return {
    ...state,
    units: state.units.map((candidate) => {
      if (candidate.id !== unitId) {
        return candidate;
      }
      const atDestination =
        Math.abs(candidate.pos.x - destination.x) <= 1e-10 &&
        Math.abs(candidate.pos.y - destination.y) <= 1e-10;
      const needsCentering = path.length === 1 && !atDestination;
      return {
        ...candidate,
        status: atDestination ? "idle" : "moving",
        target: atDestination ? null : destination,
        path: needsCentering ? [path[0], destination] : path,
        pathIndex: 1,
      };
    }),
  };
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

function advanceUnit(unit: Unit): Unit {
  if (unit.status !== "moving" || !unit.path || unit.path.length === 0) {
    return unit;
  }

  const definition = getUnitDefinition(unit.defId);
  const speed = definition?.speed ?? 1;
  let remainingMove = speed * SECONDS_PER_TICK;
  let waypointIndex = unit.pathIndex ?? 1;
  let position = { ...unit.pos };

  while (remainingMove > 1e-10 && waypointIndex < unit.path.length) {
    const waypoint = unit.path[waypointIndex];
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

  if (waypointIndex < unit.path.length) {
    return {
      ...unit,
      pos: position,
      status: "moving",
      pathIndex: waypointIndex,
    };
  }

  return finishMovement(unit, unit.target ?? position);
}

/** Детерминированно продвигает симуляцию ровно на один тик (1/20 секунды). */
export function step(state: GameState): GameState {
  const advanced: GameState = {
    ...state,
    tick: state.tick + 1,
    units: state.units.map((unit) => advanceUnit(unit)),
  };
  return refreshFog(advanced);
}
