import {
  centerCameraAtWorld,
  clampCamera,
  panCameraByScreenDelta,
  panCameraWorld,
  zoomCameraAtPoint,
  type Camera,
} from "./camera";
import { TILE_SIZE } from "./constants";
import {
  drawMinimap,
  getMinimapLayout,
  isInsideMinimap,
  minimapPointToTile,
} from "./minimap";
import { renderGame, type PlacementGhost, type Viewport } from "./renderer";
import {
  getBuildingAt,
  getBuildingDefinition,
  getUnitDefinition,
  orderContextCommand,
  placeBuilding,
  queueUnitTraining,
  SECONDS_PER_TICK,
  validateBuildingPlacement,
} from "../sim/engine";
import buildingsJson from "../data/buildings.json";
import { createAiControllerState, stepWithAi, type AiControllerState } from "../sim/ai";
import {
  createMissionGameState,
  evaluateMissionOutcome,
  getMissionDefinition,
  listMissionDefinitions,
  type MissionOutcome,
} from "../sim/missions";
import type {
  Building,
  BuildingDef,
  Cost,
  DifficultyId,
  MissionDefinition,
  Unit,
  Vec2,
} from "../sim/types";

const PLAYER_FACTION = "dogs" as const;
const KEYBOARD_PAN_SPEED_SCREEN_PX = 520;
const WHEEL_LINE_HEIGHT_PX = 16;
const CAMERA_KEYS = new Set(["w", "a", "s", "d", "arrowup", "arrowleft", "arrowdown", "arrowright"]);
const BUILDING_DEFINITIONS = buildingsJson as unknown as BuildingDef[];
const BUILDING_BUTTON_NAMES: Record<BuildingDef["kind"], string> = {
  townhall: "Ратуша",
  house: "Домик",
  school: "Школа",
  workshop: "Мастерская",
  tower: "Башня",
};

interface ScreenPoint {
  x: number;
  y: number;
}

interface PlacementMode {
  buildingDefId: string;
}

/**
 * Canvas 2D рендер, камера, ввод мыши/клавиатуры, HUD.
 * Вся логика игры живёт в src/sim/ — сюда только отображение и ввод.
 */
export function bootstrap(root: HTMLElement): void {
  root.style.position = "relative";
  const canvas = document.createElement("canvas");
  canvas.style.display = "block";
  canvas.style.position = "absolute";
  canvas.style.inset = "0";
  root.appendChild(canvas);

  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas 2D не поддерживается");
  }
  const ctx: CanvasRenderingContext2D = context;

  const hud = document.createElement("div");
  hud.style.position = "absolute";
  hud.style.left = "0";
  hud.style.right = "0";
  hud.style.top = "0";
  hud.style.zIndex = "2";
  hud.style.pointerEvents = "none";
  hud.style.fontFamily = "system-ui, sans-serif";

  const resourceBar = document.createElement("div");
  resourceBar.style.boxSizing = "border-box";
  resourceBar.style.width = "100%";
  resourceBar.style.padding = "7px 12px";
  resourceBar.style.color = "#fff6d8";
  resourceBar.style.background = "rgba(38, 24, 15, 0.9)";
  resourceBar.style.fontWeight = "700";
  resourceBar.style.fontSize = "14px";
  resourceBar.style.textShadow = "0 1px 2px #000";
  hud.appendChild(resourceBar);

  const actionPanel = document.createElement("div");
  actionPanel.style.display = "flex";
  actionPanel.style.flexDirection = "column";
  actionPanel.style.alignItems = "flex-start";
  actionPanel.style.gap = "4px";
  actionPanel.style.margin = "6px 0 0 8px";
  hud.appendChild(actionPanel);

  const actionButtons = document.createElement("div");
  actionButtons.style.display = "flex";
  actionButtons.style.flexWrap = "wrap";
  actionButtons.style.maxWidth = "720px";
  actionButtons.style.gap = "6px";
  actionButtons.style.pointerEvents = "auto";
  actionPanel.appendChild(actionButtons);

  const actionStatus = document.createElement("div");
  actionStatus.style.color = "#fff6d8";
  actionStatus.style.background = "rgba(38, 24, 15, 0.72)";
  actionStatus.style.borderRadius = "4px";
  actionStatus.style.padding = "3px 7px";
  actionStatus.style.fontSize = "12px";
  actionStatus.style.textShadow = "0 1px 2px #000";
  actionPanel.appendChild(actionStatus);

  root.appendChild(hud);

  const startOverlay = document.createElement("div");
  startOverlay.style.position = "absolute";
  startOverlay.style.inset = "0";
  startOverlay.style.zIndex = "5";
  startOverlay.style.display = "flex";
  startOverlay.style.alignItems = "center";
  startOverlay.style.justifyContent = "center";
  startOverlay.style.background = "linear-gradient(rgba(35, 21, 13, 0.94), rgba(55, 34, 18, 0.96))";
  startOverlay.style.fontFamily = "system-ui, sans-serif";
  startOverlay.style.color = "#fff6d8";

  const menuCard = document.createElement("div");
  menuCard.style.width = "min(720px, calc(100% - 32px))";
  menuCard.style.maxHeight = "calc(100% - 32px)";
  menuCard.style.overflow = "auto";
  menuCard.style.boxSizing = "border-box";
  menuCard.style.padding = "22px";
  menuCard.style.border = "2px solid rgba(255, 226, 143, 0.72)";
  menuCard.style.borderRadius = "14px";
  menuCard.style.background = "rgba(58, 35, 20, 0.96)";
  menuCard.style.boxShadow = "0 18px 50px rgba(0, 0, 0, 0.45)";
  startOverlay.appendChild(menuCard);
  root.appendChild(startOverlay);

  const endOverlay = document.createElement("div");
  endOverlay.style.position = "absolute";
  endOverlay.style.inset = "0";
  endOverlay.style.zIndex = "6";
  endOverlay.style.display = "none";
  endOverlay.style.alignItems = "center";
  endOverlay.style.justifyContent = "center";
  endOverlay.style.background = "rgba(24, 15, 10, 0.66)";
  endOverlay.style.fontFamily = "system-ui, sans-serif";

  const endCard = document.createElement("div");
  endCard.style.width = "min(470px, calc(100% - 32px))";
  endCard.style.boxSizing = "border-box";
  endCard.style.padding = "22px";
  endCard.style.border = "2px solid rgba(255, 226, 143, 0.78)";
  endCard.style.borderRadius = "14px";
  endCard.style.color = "#fff6d8";
  endCard.style.background = "rgba(62, 38, 21, 0.98)";
  endCard.style.textAlign = "center";
  endCard.style.boxShadow = "0 18px 50px rgba(0, 0, 0, 0.48)";
  endOverlay.appendChild(endCard);
  root.appendChild(endOverlay);

  let viewport: Viewport = { width: 800, height: 600 };
  let pixelRatio = 1;

  function resizeCanvas(): void {
    const width = Math.max(1, root.clientWidth || window.innerWidth || 800);
    const height = Math.max(1, root.clientHeight || window.innerHeight || 600);
    pixelRatio = window.devicePixelRatio || 1;
    viewport = { width, height };
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  resizeCanvas();

  let currentMission: MissionDefinition = getMissionDefinition("01") ?? listMissionDefinitions()[0];
  let currentDifficulty: DifficultyId = currentMission.aiDifficulty;
  let state = createMissionGameState(currentMission);
  let aiState: AiControllerState = createAiControllerState(currentDifficulty, currentMission.aiFaction, currentMission.playerFaction);
  let gameStarted = false;
  let outcome: MissionOutcome = "playing";
  const worldWidth = state.map.width * TILE_SIZE;
  const worldHeight = state.map.height * TILE_SIZE;
  const [dogsStart] = state.map.startPositions;
  let camera: Camera = centerCameraAtWorld(
    { x: 0, y: 0, zoom: 1 },
    (dogsStart.x + 0.5) * TILE_SIZE,
    (dogsStart.y + 0.5) * TILE_SIZE,
    viewport.width,
    viewport.height,
    worldWidth,
    worldHeight,
  );

  let selectedUnitIds: ReadonlySet<number> = new Set(
    state.units.filter((unit) => unit.faction === PLAYER_FACTION).map((unit) => unit.id),
  );
  let selectedBuildingId: number | null = null;
  let placementMode: PlacementMode | null = null;
  let mouseScreen: ScreenPoint | null = null;
  let selectionDragStart: ScreenPoint | null = null;
  let selectionDragCurrent: ScreenPoint | null = null;
  let actionSignature = "";
  let menuMissionId = currentMission.id;
  let menuDifficulty: DifficultyId = currentDifficulty;

  function centerCameraOnPlayerStart(): void {
    const start = state.map.startPositions[0];
    camera = centerCameraAtWorld(
      camera,
      (start.x + 0.5) * TILE_SIZE,
      (start.y + 0.5) * TILE_SIZE,
      viewport.width,
      viewport.height,
      worldWidth,
      worldHeight,
    );
  }

  function startMission(missionId: string, difficulty: DifficultyId): void {
    const mission = getMissionDefinition(missionId);
    if (!mission) {
      return;
    }
    currentMission = mission;
    currentDifficulty = difficulty;
    state = createMissionGameState(mission);
    aiState = createAiControllerState(difficulty, mission.aiFaction, mission.playerFaction);
    outcome = "playing";
    gameStarted = true;
    placementMode = null;
    selectedBuildingId = null;
    selectedUnitIds = new Set(
      state.units.filter((unit) => unit.faction === PLAYER_FACTION).map((unit) => unit.id),
    );
    actionSignature = "";
    centerCameraOnPlayerStart();
    startOverlay.style.display = "none";
    endOverlay.style.display = "none";
  }

  function renderStartMenu(): void {
    const missions = listMissionDefinitions();
    const selectedMission = getMissionDefinition(menuMissionId) ?? missions[0];
    menuMissionId = selectedMission.id;

    const title = document.createElement("h1");
    title.textContent = "Война за печеньки";
    title.style.margin = "0 0 4px";
    title.style.fontSize = "30px";

    const subtitle = document.createElement("div");
    subtitle.textContent = "Добрая стратегия без грустных концов: все устают, но никто не пропадает.";
    subtitle.style.marginBottom = "16px";
    subtitle.style.color = "#f4dba6";

    const missionLabel = document.createElement("div");
    missionLabel.textContent = "Выбери миссию";
    missionLabel.style.fontWeight = "800";
    missionLabel.style.margin = "8px 0 6px";

    const missionButtons = document.createElement("div");
    missionButtons.style.display = "grid";
    missionButtons.style.gap = "6px";
    for (const mission of missions) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `${mission.id}. ${mission.title}`;
      button.style.textAlign = "left";
      button.style.border = mission.id === menuMissionId ? "2px solid #ffe875" : "1px solid rgba(255, 226, 143, 0.42)";
      button.style.borderRadius = "8px";
      button.style.padding = "8px 10px";
      button.style.color = "#fff6d8";
      button.style.background = mission.id === menuMissionId ? "rgba(129, 78, 31, 0.96)" : "rgba(43, 28, 18, 0.9)";
      button.style.cursor = "pointer";
      button.addEventListener("click", () => {
        menuMissionId = mission.id;
        renderStartMenu();
      });
      missionButtons.appendChild(button);
    }

    const difficultyLabel = document.createElement("div");
    difficultyLabel.textContent = "Выбери сложность";
    difficultyLabel.style.fontWeight = "800";
    difficultyLabel.style.margin = "14px 0 6px";

    const difficultyButtons = document.createElement("div");
    difficultyButtons.style.display = "flex";
    difficultyButtons.style.gap = "8px";
    const difficulties: Array<{ id: DifficultyId; name: string }> = [
      { id: "easy", name: "Лёгкий" },
      { id: "normal", name: "Обычный" },
      { id: "hard", name: "Сложный" },
    ];
    for (const difficulty of difficulties) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = difficulty.name;
      button.style.border = difficulty.id === menuDifficulty ? "2px solid #ffe875" : "1px solid rgba(255, 226, 143, 0.42)";
      button.style.borderRadius = "8px";
      button.style.padding = "8px 12px";
      button.style.color = "#fff6d8";
      button.style.background = difficulty.id === menuDifficulty ? "rgba(129, 78, 31, 0.96)" : "rgba(43, 28, 18, 0.9)";
      button.style.cursor = "pointer";
      button.addEventListener("click", () => {
        menuDifficulty = difficulty.id;
        renderStartMenu();
      });
      difficultyButtons.appendChild(button);
    }

    const briefing = document.createElement("p");
    briefing.textContent = selectedMission.briefing;
    briefing.style.lineHeight = "1.45";
    briefing.style.padding = "10px 12px";
    briefing.style.borderRadius = "8px";
    briefing.style.background = "rgba(30, 20, 14, 0.62)";

    const startButton = document.createElement("button");
    startButton.type = "button";
    startButton.textContent = "Начать приключение";
    startButton.style.border = "0";
    startButton.style.borderRadius = "10px";
    startButton.style.padding = "11px 18px";
    startButton.style.color = "#3a2210";
    startButton.style.background = "#ffd966";
    startButton.style.fontWeight = "900";
    startButton.style.fontSize = "16px";
    startButton.style.cursor = "pointer";
    startButton.addEventListener("click", () => startMission(menuMissionId, menuDifficulty));

    menuCard.replaceChildren(
      title,
      subtitle,
      missionLabel,
      missionButtons,
      difficultyLabel,
      difficultyButtons,
      briefing,
      startButton,
    );
  }

  function showEndModal(result: Exclude<MissionOutcome, "playing">): void {
    const victory = result === "victory";
    const title = document.createElement("h2");
    title.textContent = victory ? currentMission.victory.title : currentMission.defeat.title;
    title.style.margin = "0 0 8px";

    const text = document.createElement("p");
    text.textContent = victory ? currentMission.victory.text : currentMission.defeat.text;
    text.style.lineHeight = "1.45";

    const buttons = document.createElement("div");
    buttons.style.display = "flex";
    buttons.style.justifyContent = "center";
    buttons.style.gap = "10px";

    const retryButton = document.createElement("button");
    retryButton.type = "button";
    retryButton.textContent = victory ? "Играть ещё раз" : "Попробовать снова";
    retryButton.style.border = "0";
    retryButton.style.borderRadius = "9px";
    retryButton.style.padding = "9px 13px";
    retryButton.style.color = "#3a2210";
    retryButton.style.background = "#ffd966";
    retryButton.style.fontWeight = "800";
    retryButton.style.cursor = "pointer";
    retryButton.addEventListener("click", () => startMission(currentMission.id, currentDifficulty));

    const menuButton = document.createElement("button");
    menuButton.type = "button";
    menuButton.textContent = "Выбрать миссию";
    menuButton.style.border = "1px solid rgba(255, 226, 143, 0.55)";
    menuButton.style.borderRadius = "9px";
    menuButton.style.padding = "9px 13px";
    menuButton.style.color = "#fff6d8";
    menuButton.style.background = "rgba(43, 28, 18, 0.9)";
    menuButton.style.cursor = "pointer";
    menuButton.addEventListener("click", () => {
      gameStarted = false;
      endOverlay.style.display = "none";
      startOverlay.style.display = "flex";
      renderStartMenu();
    });

    buttons.replaceChildren(retryButton, menuButton);
    endCard.replaceChildren(title, text, buttons);
    endOverlay.style.display = "flex";
  }

  function updateMissionOutcome(): void {
    if (!gameStarted || outcome !== "playing") {
      return;
    }
    const result = evaluateMissionOutcome(state, currentMission);
    if (result === "playing") {
      return;
    }
    outcome = result;
    showEndModal(result);
  }

  function clampCurrentCamera(): void {
    camera = clampCamera(camera, viewport.width, viewport.height, worldWidth, worldHeight);
  }

  window.addEventListener("resize", () => {
    resizeCanvas();
    clampCurrentCamera();
  });

  const pressedKeys = new Set<string>();
  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (key === "escape" && placementMode) {
      placementMode = null;
      event.preventDefault();
      return;
    }
    if (CAMERA_KEYS.has(key)) {
      pressedKeys.add(key);
      event.preventDefault();
    }
  });
  window.addEventListener("keyup", (event) => {
    pressedKeys.delete(event.key.toLowerCase());
  });
  window.addEventListener("blur", () => {
    pressedKeys.clear();
  });

  function canvasPoint(event: MouseEvent | WheelEvent): ScreenPoint {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function screenToWorld(point: ScreenPoint): ScreenPoint {
    return {
      x: camera.x + point.x / camera.zoom,
      y: camera.y + point.y / camera.zoom,
    };
  }

  function screenToTile(point: ScreenPoint): Vec2 {
    const world = screenToWorld(point);
    return {
      x: Math.floor(world.x / TILE_SIZE),
      y: Math.floor(world.y / TILE_SIZE),
    };
  }

  function unitScreenCenter(unit: Unit): ScreenPoint {
    return {
      x: ((unit.pos.x + 0.5) * TILE_SIZE - camera.x) * camera.zoom,
      y: ((unit.pos.y + 0.5) * TILE_SIZE - camera.y) * camera.zoom,
    };
  }

  function jumpCameraToMinimapPoint(x: number, y: number): void {
    const layout = getMinimapLayout(viewport, state.map);
    const tile = minimapPointToTile(layout, x, y);
    camera = centerCameraAtWorld(
      camera,
      tile.x * TILE_SIZE,
      tile.y * TILE_SIZE,
      viewport.width,
      viewport.height,
      worldWidth,
      worldHeight,
    );
  }

  function pickPlayerUnit(point: ScreenPoint): Unit | null {
    let best: Unit | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    const hitRadius = Math.max(7, TILE_SIZE * camera.zoom * 0.46);
    for (const unit of state.units) {
      if (unit.faction !== PLAYER_FACTION) {
        continue;
      }
      const center = unitScreenCenter(unit);
      const distance = Math.hypot(center.x - point.x, center.y - point.y);
      if (distance <= hitRadius && distance < bestDistance) {
        best = unit;
        bestDistance = distance;
      }
    }
    return best;
  }

  function selectAtPoint(point: ScreenPoint): void {
    const unit = pickPlayerUnit(point);
    if (unit) {
      selectedUnitIds = new Set([unit.id]);
      selectedBuildingId = null;
      return;
    }

    const tile = screenToTile(point);
    const building = getBuildingAt(state, tile);
    if (building?.faction === PLAYER_FACTION) {
      selectedUnitIds = new Set();
      selectedBuildingId = building.id;
      return;
    }

    selectedUnitIds = new Set();
    selectedBuildingId = null;
  }

  function selectUnitsInDragRect(start: ScreenPoint, end: ScreenPoint): void {
    const minX = Math.min(start.x, end.x);
    const maxX = Math.max(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const maxY = Math.max(start.y, end.y);
    const ids = state.units
      .filter((unit) => {
        if (unit.faction !== PLAYER_FACTION) {
          return false;
        }
        const center = unitScreenCenter(unit);
        return center.x >= minX && center.x <= maxX && center.y >= minY && center.y <= maxY;
      })
      .map((unit) => unit.id);
    selectedUnitIds = new Set(ids);
    selectedBuildingId = null;
  }

  function selectedUnits(): Unit[] {
    return state.units.filter((unit) => unit.faction === PLAYER_FACTION && selectedUnitIds.has(unit.id));
  }

  function selectedBuilding(): Building | null {
    return selectedBuildingId === null
      ? null
      : (state.buildings.find((building) => building.id === selectedBuildingId) ?? null);
  }

  function canAfford(cost: Cost): boolean {
    const resources = state.resources[PLAYER_FACTION];
    return resources.cookies >= cost.cookies && resources.materials >= cost.materials;
  }

  function makeActionButton(label: string, onClick: () => void, enabled = true): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = !enabled;
    button.style.border = "1px solid rgba(255, 235, 170, 0.72)";
    button.style.borderRadius = "5px";
    button.style.padding = "6px 9px";
    button.style.color = enabled ? "#fff6d8" : "#9f927c";
    button.style.background = enabled ? "rgba(98, 60, 28, 0.94)" : "rgba(48, 38, 30, 0.9)";
    button.style.font = "600 12px system-ui, sans-serif";
    button.style.cursor = enabled ? "pointer" : "default";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!button.disabled) {
        onClick();
      }
    });
    return button;
  }

  function syncHud(): void {
    const resources = state.resources[PLAYER_FACTION];
    resourceBar.textContent = `Печеньки: ${resources.cookies}   Стройматериалы: ${resources.materials}   Жители: ${resources.supplyUsed} / ${resources.supplyMax}`;

    const units = selectedUnits();
    const builders = units.filter((unit) => getUnitDefinition(unit.defId)?.role === "builder");
    const building = selectedBuilding();
    const buildingDefinition = building ? getBuildingDefinition(building.defId) : undefined;
    const queueLength = building?.trainingQueue.length ?? 0;
    const signature = [
      [...selectedUnitIds].sort((a, b) => a - b).join(","),
      selectedBuildingId ?? "none",
      placementMode?.buildingDefId ?? "none",
      resources.cookies,
      resources.materials,
      resources.supplyUsed,
      resources.supplyMax,
      queueLength,
    ].join("|");

    if (signature !== actionSignature) {
      actionSignature = signature;
      actionButtons.replaceChildren();

      if (placementMode) {
        actionButtons.appendChild(
          makeActionButton("Отмена", () => {
            placementMode = null;
          }),
        );
      } else if (builders.length > 0) {
        for (const definition of BUILDING_DEFINITIONS.filter((candidate) => candidate.faction === PLAYER_FACTION)) {
          actionButtons.appendChild(
            makeActionButton(
              `${BUILDING_BUTTON_NAMES[definition.kind]} (${definition.cost.cookies}/${definition.cost.materials})`,
              () => {
                placementMode = { buildingDefId: definition.id };
              },
              canAfford(definition.cost),
            ),
          );
        }
      } else if (building && buildingDefinition && buildingDefinition.canTrain.length > 0) {
        for (const unitDefId of buildingDefinition.canTrain) {
          const unitDefinition = getUnitDefinition(unitDefId);
          if (!unitDefinition) {
            continue;
          }
          const shortName = unitDefinition.name.split("-")[1] ?? unitDefinition.name;
          const enabled = Boolean(
            !building.underConstruction &&
              !building.collapsed &&
              canAfford(unitDefinition.cost) &&
              resources.supplyUsed + unitDefinition.supply <= resources.supplyMax,
          );
          actionButtons.appendChild(
            makeActionButton(
              `${shortName} (${unitDefinition.cost.cookies}/${unitDefinition.cost.materials})`,
              () => {
                state = queueUnitTraining(state, building.id, unitDefId);
              },
              enabled,
            ),
          );
        }
      }
    }

    if (placementMode) {
      const definition = getBuildingDefinition(placementMode.buildingDefId);
      actionStatus.textContent = `${definition?.name ?? "Здание"}: ЛКМ — поставить, ПКМ или Esc — отмена`;
    } else if (building && building.trainingQueue.length > 0) {
      const job = building.trainingQueue[0];
      const unitDefinition = getUnitDefinition(job.unitDefId);
      const total = unitDefinition?.buildTimeTicks ?? 1;
      const percent = Math.floor(((total - job.remainingTicks) / total) * 100);
      actionStatus.textContent = `Найм: ${unitDefinition?.name ?? job.unitDefId} — ${percent}%`;
    } else if (building) {
      actionStatus.textContent = building.underConstruction ? "Здание строится" : "Здание выбрано";
    } else if (units.length > 0) {
      actionStatus.textContent = `Выбрано юнитов: ${units.length}. ПКМ — приказ`;
    } else {
      actionStatus.textContent = "ЛКМ — выбрать, рамка — выбрать группу";
    }
  }

  function tryPlaceBuilding(point: ScreenPoint): void {
    if (!placementMode) {
      return;
    }
    const tile = screenToTile(point);
    const validation = validateBuildingPlacement(state, PLAYER_FACTION, placementMode.buildingDefId, tile);
    if (!validation.valid) {
      return;
    }
    state = placeBuilding(state, PLAYER_FACTION, placementMode.buildingDefId, tile, [...selectedUnitIds]);
    placementMode = null;
  }

  function issueContextCommand(point: ScreenPoint): void {
    if (selectedUnitIds.size === 0) {
      return;
    }
    state = orderContextCommand(state, [...selectedUnitIds], screenToTile(point));
  }

  let cameraDragLast: ScreenPoint | null = null;
  let minimapDragging = false;

  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
  });

  canvas.addEventListener("mousedown", (event) => {
    const point = canvasPoint(event);
    const minimapLayout = getMinimapLayout(viewport, state.map);

    if (event.button === 0 && isInsideMinimap(minimapLayout, point.x, point.y)) {
      minimapDragging = true;
      jumpCameraToMinimapPoint(point.x, point.y);
      event.preventDefault();
      return;
    }

    if (event.button === 0 && placementMode) {
      tryPlaceBuilding(point);
      event.preventDefault();
      return;
    }

    if (event.button === 0) {
      selectionDragStart = point;
      selectionDragCurrent = point;
      event.preventDefault();
      return;
    }

    if (event.button === 1) {
      cameraDragLast = point;
      event.preventDefault();
      return;
    }

    if (event.button === 2) {
      if (placementMode) {
        placementMode = null;
      } else if (!isInsideMinimap(minimapLayout, point.x, point.y)) {
        issueContextCommand(point);
      }
      event.preventDefault();
    }
  });

  window.addEventListener("mousemove", (event) => {
    const point = canvasPoint(event);
    mouseScreen = point;
    if (minimapDragging) {
      jumpCameraToMinimapPoint(point.x, point.y);
      return;
    }
    if (cameraDragLast) {
      camera = panCameraByScreenDelta(
        camera,
        point.x - cameraDragLast.x,
        point.y - cameraDragLast.y,
        viewport.width,
        viewport.height,
        worldWidth,
        worldHeight,
      );
      cameraDragLast = point;
    }
    if (selectionDragStart) {
      selectionDragCurrent = point;
    }
  });

  canvas.addEventListener("mouseleave", () => {
    mouseScreen = null;
  });

  window.addEventListener("mouseup", (event) => {
    const point = canvasPoint(event);
    if (event.button === 0) {
      if (minimapDragging) {
        minimapDragging = false;
        return;
      }
      if (selectionDragStart) {
        const start = selectionDragStart;
        const distance = Math.hypot(point.x - start.x, point.y - start.y);
        if (distance < 6) {
          selectAtPoint(start);
        } else {
          selectUnitsInDragRect(start, point);
        }
        selectionDragStart = null;
        selectionDragCurrent = null;
      }
    }
    if (event.button === 1) {
      cameraDragLast = null;
    }
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const point = canvasPoint(event);
      const deltaYPx =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * WHEEL_LINE_HEIGHT_PX
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * viewport.height
            : event.deltaY;
      camera = zoomCameraAtPoint(
        camera,
        point.x,
        point.y,
        Math.exp(-deltaYPx * 0.001),
        viewport.width,
        viewport.height,
        worldWidth,
        worldHeight,
      );
    },
    { passive: false },
  );

  function updateKeyboardCamera(deltaSeconds: number): void {
    const right = pressedKeys.has("d") || pressedKeys.has("arrowright") ? 1 : 0;
    const left = pressedKeys.has("a") || pressedKeys.has("arrowleft") ? 1 : 0;
    const down = pressedKeys.has("s") || pressedKeys.has("arrowdown") ? 1 : 0;
    const up = pressedKeys.has("w") || pressedKeys.has("arrowup") ? 1 : 0;
    const dx = right - left;
    const dy = down - up;
    if (dx === 0 && dy === 0) {
      return;
    }

    const length = Math.hypot(dx, dy);
    const speedWorldPx = KEYBOARD_PAN_SPEED_SCREEN_PX / camera.zoom;
    camera = panCameraWorld(
      camera,
      (dx / length) * speedWorldPx * deltaSeconds,
      (dy / length) * speedWorldPx * deltaSeconds,
      viewport.width,
      viewport.height,
      worldWidth,
      worldHeight,
    );
  }

  function currentPlacementGhost(): PlacementGhost | null {
    if (!placementMode || !mouseScreen) {
      return null;
    }
    const definition = getBuildingDefinition(placementMode.buildingDefId);
    if (!definition) {
      return null;
    }
    const tile = screenToTile(mouseScreen);
    return {
      pos: tile,
      size: definition.size,
      valid: validateBuildingPlacement(state, PLAYER_FACTION, placementMode.buildingDefId, tile).valid,
    };
  }

  let lastFrameTime = performance.now();
  let accumulatorSeconds = 0;

  function frame(now: number): void {
    const deltaSeconds = Math.min(0.25, (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    accumulatorSeconds += deltaSeconds;

    while (accumulatorSeconds >= SECONDS_PER_TICK) {
      if (gameStarted && outcome === "playing") {
        const controlled = stepWithAi(state, aiState);
        state = controlled.state;
        aiState = controlled.aiState;
      }
      accumulatorSeconds -= SECONDS_PER_TICK;
    }

    updateMissionOutcome();
    updateKeyboardCamera(deltaSeconds);
    syncHud();
    renderGame(ctx, state, camera, viewport, {
      selectedUnitIds,
      selectedBuildingId,
      dragRect:
        selectionDragStart && selectionDragCurrent
          ? {
              x0: selectionDragStart.x,
              y0: selectionDragStart.y,
              x1: selectionDragCurrent.x,
              y1: selectionDragCurrent.y,
            }
          : null,
      placementGhost: currentPlacementGhost(),
    });
    drawMinimap(ctx, state, camera, viewport);
    requestAnimationFrame(frame);
  }

  clampCurrentCamera();
  syncHud();
  renderStartMenu();
  requestAnimationFrame(frame);
}
