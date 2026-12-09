import easyJson from "../data/difficulties/easy.json";
import normalJson from "../data/difficulties/normal.json";
import hardJson from "../data/difficulties/hard.json";
import {
  getBuildingDefinition,
  getUnitDefinition,
  orderAttack,
  orderConstruct,
  orderHarvest,
  orderMoveGroup,
  placeBuilding,
  queueUnitTraining,
  step,
  validateBuildingPlacement,
} from "./engine";
import { getTile, tileIndex } from "./map";
import type {
  Building,
  DifficultyDef,
  DifficultyId,
  Faction,
  GameState,
  Unit,
  UnitRole,
  Vec2,
} from "./types";

const difficultyDefinitions = new Map<DifficultyId, DifficultyDef>(
  [easyJson, normalJson, hardJson].map((definition) => [
    definition.id as DifficultyId,
    definition as unknown as DifficultyDef,
  ]),
);

export function getDifficultyDefinition(id: DifficultyId): DifficultyDef {
  const definition = difficultyDefinitions.get(id);
  if (!definition) {
    throw new Error(`Неизвестная сложность ИИ: ${id}`);
  }
  return definition;
}

export interface AiControllerState {
  faction: Faction;
  targetFaction: Faction;
  difficultyId: DifficultyId;
  nextThinkTick: number;
  nextWaveTick: number;
  waveIndex: number;
}

export function createAiControllerState(
  difficultyId: DifficultyId,
  faction: Faction,
  targetFaction: Faction,
): AiControllerState {
  const difficulty = getDifficultyDefinition(difficultyId);
  return {
    faction,
    targetFaction,
    difficultyId,
    nextThinkTick: 0,
    nextWaveTick: difficulty.initialWaveDelayTicks,
    waveIndex: 0,
  };
}

function isActive(unit: Unit): boolean {
  return unit.status !== "tired" && unit.status !== "resting";
}

function isOperational(building: Building): boolean {
  return !building.underConstruction && !building.collapsed;
}

function roleOf(unit: Unit): UnitRole | undefined {
  return getUnitDefinition(unit.defId)?.role;
}

function factionBuilders(state: GameState, faction: Faction): Unit[] {
  return state.units.filter((unit) => unit.faction === faction && roleOf(unit) === "builder");
}

function factionMilitary(state: GameState, faction: Faction): Unit[] {
  return state.units.filter((unit) => {
    const definition = getUnitDefinition(unit.defId);
    return unit.faction === faction && definition && definition.role !== "builder" && definition.attack > 0;
  });
}

function completedKind(state: GameState, faction: Faction, kind: string): Building | undefined {
  return state.buildings.find(
    (building) =>
      building.faction === faction &&
      isOperational(building) &&
      getBuildingDefinition(building.defId)?.kind === kind,
  );
}

function hasKindIncludingConstruction(state: GameState, faction: Faction, kind: string): boolean {
  return state.buildings.some(
    (building) =>
      building.faction === faction &&
      !building.collapsed &&
      getBuildingDefinition(building.defId)?.kind === kind,
  );
}

function hasUnderConstructionKind(state: GameState, faction: Faction, kind: string): boolean {
  return state.buildings.some(
    (building) =>
      building.faction === faction &&
      building.underConstruction &&
      !building.collapsed &&
      getBuildingDefinition(building.defId)?.kind === kind,
  );
}

function availableBuilders(state: GameState, faction: Faction): Unit[] {
  return factionBuilders(state, faction)
    .filter((unit) => isActive(unit) && unit.order?.type !== "construct")
    .slice(0, 2);
}

function resumeStalledConstruction(state: GameState, faction: Faction): GameState {
  const stalled = state.buildings.find(
    (building) =>
      building.faction === faction &&
      building.underConstruction &&
      !building.collapsed &&
      !state.units.some(
        (unit) =>
          unit.faction === faction &&
          isActive(unit) &&
          unit.order?.type === "construct" &&
          unit.order.buildingId === building.id,
      ),
  );
  if (!stalled) {
    return state;
  }
  const builders = availableBuilders(state, faction).map((unit) => unit.id);
  return builders.length > 0 ? orderConstruct(state, builders, stalled.id) : state;
}

function findNearestResource(
  state: GameState,
  from: Vec2,
  resourceType: "cookies" | "materials",
): Vec2 | null {
  const matches: Vec2[] = [];
  for (let y = 0; y < state.map.height; y += 1) {
    for (let x = 0; x < state.map.width; x += 1) {
      if (state.map.tiles[tileIndex(state.map, x, y)] === resourceType) {
        matches.push({ x, y });
      }
    }
  }
  matches.sort((a, b) => {
    const distanceA = Math.hypot(a.x - from.x, a.y - from.y);
    const distanceB = Math.hypot(b.x - from.x, b.y - from.y);
    if (distanceA !== distanceB) {
      return distanceA - distanceB;
    }
    return a.y === b.y ? a.x - b.x : a.y - b.y;
  });
  return matches[0] ?? null;
}

function findPlacementNear(
  state: GameState,
  faction: Faction,
  buildingDefId: string,
  anchor: Vec2,
): Vec2 | null {
  const definition = getBuildingDefinition(buildingDefId);
  if (!definition) {
    return null;
  }
  for (let radius = 1; radius <= 12; radius += 1) {
    for (let y = anchor.y - radius; y <= anchor.y + radius; y += 1) {
      for (let x = anchor.x - radius; x <= anchor.x + radius; x += 1) {
        if (Math.max(Math.abs(x - anchor.x), Math.abs(y - anchor.y)) !== radius) {
          continue;
        }
        const candidate = { x, y };
        if (validateBuildingPlacement(state, faction, buildingDefId, candidate).valid) {
          return candidate;
        }
      }
    }
  }
  return null;
}

function tryBuild(
  state: GameState,
  faction: Faction,
  kind: "house" | "school" | "workshop",
): GameState {
  if (kind === "house" && hasUnderConstructionKind(state, faction, kind)) {
    return state;
  }
  if (kind !== "house" && hasKindIncludingConstruction(state, faction, kind)) {
    return state;
  }
  const buildingDefId = `${faction === "dogs" ? "dog" : "cat"}_${kind}`;
  const townhall = completedKind(state, faction, "townhall") ?? state.buildings.find((building) => building.faction === faction);
  if (!townhall) {
    return state;
  }
  const pos = findPlacementNear(state, faction, buildingDefId, townhall.pos);
  if (!pos) {
    return state;
  }
  const builders = availableBuilders(state, faction).map((unit) => unit.id);
  if (builders.length === 0) {
    return state;
  }
  return placeBuilding(state, faction, buildingDefId, pos, builders);
}

function tryTrain(state: GameState, faction: Faction, unitDefId: string): GameState {
  const building = state.buildings.find(
    (candidate) =>
      candidate.faction === faction &&
      isOperational(candidate) &&
      (getBuildingDefinition(candidate.defId)?.canTrain.includes(unitDefId) ?? false) &&
      candidate.trainingQueue.length < 2,
  );
  return building ? queueUnitTraining(state, building.id, unitDefId) : state;
}

function assignHarvesters(state: GameState, faction: Faction): GameState {
  let next = state;
  const builders = factionBuilders(next, faction).filter(
    (unit) => isActive(unit) && ((unit.status === "idle" && !unit.order) || unit.order?.type === "harvest"),
  );
  for (const builder of builders) {
    const resources = next.resources[faction];
    const desiredType = resources.materials < Math.max(40, resources.cookies / 2) ? "materials" : "cookies";
    const currentType = builder.order?.type === "harvest" ? builder.order.resourceType : null;
    if (currentType === desiredType) {
      continue;
    }
    const resourcePos = findNearestResource(next, builder.pos, desiredType);
    if (resourcePos && getTile(next.map, resourcePos) === desiredType) {
      next = orderHarvest(next, [builder.id], resourcePos);
    }
  }
  return next;
}

function trainAiUnits(state: GameState, faction: Faction, difficulty: DifficultyDef, thinkIndex: number): GameState {
  let next = state;
  const prefix = faction === "dogs" ? "dog" : "cat";
  const builders = factionBuilders(next, faction).length;
  const townhallQueue = next.buildings
    .filter((building) => building.faction === faction && getBuildingDefinition(building.defId)?.kind === "townhall")
    .reduce((total, building) => total + building.trainingQueue.length, 0);
  if (builders + townhallQueue < difficulty.workerCap) {
    next = tryTrain(next, faction, `${prefix}_builder`);
  }

  const militaryCount = factionMilitary(next, faction).filter((unit) => isActive(unit)).length;
  if (militaryCount >= difficulty.waveSize + 2) {
    return next;
  }

  const trainingCycle: string[] = [
    `${prefix}_defender`,
    `${prefix}_scout`,
    `${prefix}_healer`,
    `${prefix}_ranged`,
    `${prefix}_trickster`,
  ];
  const unitDefId = trainingCycle[thinkIndex % trainingCycle.length];
  return tryTrain(next, faction, unitDefId);
}

function think(state: GameState, faction: Faction, difficulty: DifficultyDef, thinkIndex: number): GameState {
  let next = assignHarvesters(state, faction);
  next = resumeStalledConstruction(next, faction);
  next = trainAiUnits(next, faction, difficulty, thinkIndex);

  const resources = next.resources[faction];
  if (resources.supplyMax - resources.supplyUsed <= 2) {
    next = tryBuild(next, faction, "house");
  }
  if (!hasKindIncludingConstruction(next, faction, "school")) {
    next = tryBuild(next, faction, "school");
  } else if (!hasKindIncludingConstruction(next, faction, "workshop")) {
    next = tryBuild(next, faction, "workshop");
  }
  return next;
}

function nearestTargetBuilding(state: GameState, faction: Faction, from: Vec2): Building | undefined {
  return state.buildings
    .filter((building) => building.faction === faction && !building.collapsed)
    .sort((a, b) => {
      const centerA = {
        x: a.pos.x + (getBuildingDefinition(a.defId)?.size.x ?? 1) / 2,
        y: a.pos.y + (getBuildingDefinition(a.defId)?.size.y ?? 1) / 2,
      };
      const centerB = {
        x: b.pos.x + (getBuildingDefinition(b.defId)?.size.x ?? 1) / 2,
        y: b.pos.y + (getBuildingDefinition(b.defId)?.size.y ?? 1) / 2,
      };
      const distanceA = Math.hypot(centerA.x - from.x, centerA.y - from.y);
      const distanceB = Math.hypot(centerB.x - from.x, centerB.y - from.y);
      return distanceA === distanceB ? a.id - b.id : distanceA - distanceB;
    })[0];
}

function launchWave(
  state: GameState,
  aiState: AiControllerState,
  difficulty: DifficultyDef,
): { state: GameState; aiState: AiControllerState } {
  const attackers = factionMilitary(state, aiState.faction)
    .filter((unit) => isActive(unit) && unit.status !== "working")
    .slice(0, difficulty.waveSize)
    .map((unit) => unit.id);
  const nextAiState = {
    ...aiState,
    nextWaveTick: aiState.nextWaveTick + difficulty.waveIntervalTicks,
    waveIndex: aiState.waveIndex + 1,
  };
  if (attackers.length === 0) {
    return { state, aiState: nextAiState };
  }

  const leader = state.units.find((unit) => unit.id === attackers[0]);
  const target = leader ? nearestTargetBuilding(state, aiState.targetFaction, leader.pos) : undefined;
  if (target) {
    return { state: orderAttack(state, attackers, "building", target.id), aiState: nextAiState };
  }
  const targetPos = state.map.startPositions[aiState.targetFaction === "dogs" ? 0 : 1] ?? state.map.startPositions[0];
  return { state: orderMoveGroup(state, attackers, targetPos), aiState: nextAiState };
}

export function runAi(
  state: GameState,
  aiState: AiControllerState,
): { state: GameState; aiState: AiControllerState } {
  const difficulty = getDifficultyDefinition(aiState.difficultyId);
  let unitsChanged = false;
  const units = state.units.map((unit) => {
    if (unit.faction !== aiState.faction || roleOf(unit) !== "builder") {
      return unit;
    }
    if (unit.gatherRateMultiplier === difficulty.gatherSpeedMultiplier) {
      return unit;
    }
    unitsChanged = true;
    return { ...unit, gatherRateMultiplier: difficulty.gatherSpeedMultiplier };
  });
  let next = unitsChanged ? { ...state, units } : state;
  let nextAiState = aiState;

  if (state.tick >= nextAiState.nextThinkTick) {
    const thinkIndex = Math.floor(nextAiState.nextThinkTick / difficulty.buildCadenceTicks);
    next = think(next, aiState.faction, difficulty, thinkIndex);
    nextAiState = {
      ...nextAiState,
      nextThinkTick: nextAiState.nextThinkTick + difficulty.buildCadenceTicks,
    };
  }
  if (state.tick >= nextAiState.nextWaveTick) {
    const wave = launchWave(next, nextAiState, difficulty);
    next = wave.state;
    nextAiState = wave.aiState;
  }
  return { state: next, aiState: nextAiState };
}

export function stepWithAi(
  state: GameState,
  aiState: AiControllerState,
): { state: GameState; aiState: AiControllerState } {
  const controlled = runAi(state, aiState);
  return { state: step(controlled.state), aiState: controlled.aiState };
}
