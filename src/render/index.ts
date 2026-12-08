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
  createInitialGameState,
  getBuildingAt,
  getBuildingDefinition,
  getUnitDefinition,
  orderContextCommand,
  placeBuilding,
  queueUnitTraining,
  SECONDS_PER_TICK,
  step,
  validateBuildingPlacement,
} from "../sim/engine";
import type { Building, Cost, Unit, Vec2 } from "../sim/types";

const PLAYER_FACTION = "dogs" as const;
const KEYBOARD_PAN_SPEED_SCREEN_PX = 520;
const WHEEL_LINE_HEIGHT_PX = 16;
const CAMERA_KEYS = new Set(["w", "a", "s", "d", "arrowup", "arrowleft", "arrowdown", "arrowright"]);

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

  let state = createInitialGameState();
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

  let selectedUnitIds: ReadonlySet<number> = new Set(state.units.map((unit) => unit.id));
  let selectedBuildingId: number | null = null;
  let placementMode: PlacementMode | null = null;
  let mouseScreen: ScreenPoint | null = null;
  let selectionDragStart: ScreenPoint | null = null;
  let selectionDragCurrent: ScreenPoint | null = null;
  let actionSignature = "";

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
    const houseDefinition = getBuildingDefinition("dog_house");
    const schoolDefinition = getBuildingDefinition("dog_school");
    const townHallDefinition = getBuildingDefinition("dog_townhall");
    const builderDefinition = getUnitDefinition("dog_builder");
    const canBuildHouse = houseDefinition ? canAfford(houseDefinition.cost) : false;
    const canBuildSchool = schoolDefinition ? canAfford(schoolDefinition.cost) : false;
    const canBuildTownHall = townHallDefinition ? canAfford(townHallDefinition.cost) : false;
    const canTrainBuilder = Boolean(
      building &&
        buildingDefinition?.canTrain.includes("dog_builder") &&
        builderDefinition &&
        !building.underConstruction &&
        canAfford(builderDefinition.cost) &&
        resources.supplyUsed + builderDefinition.supply <= resources.supplyMax,
    );
    const queueLength = building?.trainingQueue.length ?? 0;
    const signature = [
      [...selectedUnitIds].sort((a, b) => a - b).join(","),
      selectedBuildingId ?? "none",
      placementMode?.buildingDefId ?? "none",
      canBuildHouse,
      canBuildSchool,
      canBuildTownHall,
      canTrainBuilder,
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
      } else if (builders.length > 0 && houseDefinition && schoolDefinition && townHallDefinition) {
        actionButtons.appendChild(
          makeActionButton(
            `Построить Домик (${houseDefinition.cost.cookies}/${houseDefinition.cost.materials})`,
            () => {
              placementMode = { buildingDefId: "dog_house" };
            },
            canBuildHouse,
          ),
        );
        actionButtons.appendChild(
          makeActionButton(
            `Построить Площадку (${schoolDefinition.cost.cookies}/${schoolDefinition.cost.materials})`,
            () => {
              placementMode = { buildingDefId: "dog_school" };
            },
            canBuildSchool,
          ),
        );
        actionButtons.appendChild(
          makeActionButton(
            `Построить Ратушу (${townHallDefinition.cost.cookies}/${townHallDefinition.cost.materials})`,
            () => {
              placementMode = { buildingDefId: "dog_townhall" };
            },
            canBuildTownHall,
          ),
        );
      } else if (building && buildingDefinition?.canTrain.includes("dog_builder") && builderDefinition) {
        actionButtons.appendChild(
          makeActionButton(
            `Нанять Строителя (${builderDefinition.cost.cookies}/${builderDefinition.cost.materials})`,
            () => {
              if (building) {
                state = queueUnitTraining(state, building.id, "dog_builder");
              }
            },
            canTrainBuilder,
          ),
        );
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
      if (!isInsideMinimap(minimapLayout, point.x, point.y)) {
        if (placementMode) {
          placementMode = null;
        } else {
          issueContextCommand(point);
        }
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
      state = step(state);
      accumulatorSeconds -= SECONDS_PER_TICK;
    }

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
  requestAnimationFrame(frame);
}
