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
  createMinimapLayout,
  drawMinimapInLayout,
  minimapPointToTile,
} from "./minimap";
import { createSpriteLibrary } from "./sprites";
import { renderGame, type PlacementGhost, type Viewport } from "./renderer";
import {
  getBuildingAt,
  getBuildingDefinition,
  getUnitDefinition,
  orderContextCommand,
  placeBuilding,
  HEALER_COOLDOWN_TICKS,
  queueUnitTraining,
  SECONDS_PER_TICK,
  validateBuildingPlacement,
} from "../sim/engine";
import buildingsJson from "../data/buildings.json";
import unitsJson from "../data/units.json";
import { createSfxPlayer } from "../audio/sfx";
import { createAiControllerState, stepWithAi, type AiControllerState } from "../sim/ai";
import { tileIndex } from "../sim/map";
import {
  createMissionGameState,
  describeMissionObjective,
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
  TileType,
  Unit,
  UnitDef,
  Vec2,
} from "../sim/types";

const PLAYER_FACTION = "dogs" as const;
const KEYBOARD_PAN_SPEED_SCREEN_PX = 520;
const WHEEL_LINE_HEIGHT_PX = 16;
const CAMERA_KEYS = new Set(["w", "a", "s", "d", "arrowup", "arrowleft", "arrowdown", "arrowright"]);
const BUILDING_DEFINITIONS = buildingsJson as unknown as BuildingDef[];
const UNIT_DEFINITIONS = unitsJson as unknown as UnitDef[];
const TILE_TYPES: TileType[] = ["grass", "road", "water", "cookies", "materials"];
const DIFFICULTY_RANK: Record<DifficultyId, number> = { easy: 0, normal: 1, hard: 2 };
const PROGRESS_STORAGE_KEY = "cookie-wars-progress-v1";

type MissionProgress = Record<string, DifficultyId>;

function loadMissionProgress(): MissionProgress {
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as MissionProgress;
    if (typeof parsed !== "object" || parsed === null) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(([, difficulty]) => difficulty === "easy" || difficulty === "normal" || difficulty === "hard"),
    );
  } catch {
    return {};
  }
}

function rememberMissionCompletion(missionId: string, difficulty: DifficultyId): void {
  const progress = loadMissionProgress();
  const previous = progress[missionId];
  if (!previous || DIFFICULTY_RANK[difficulty] >= DIFFICULTY_RANK[previous]) {
    progress[missionId] = difficulty;
  }
  try {
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Прогресс — приятное дополнение; игра не должна ломаться без localStorage.
  }
}

const BUILDING_BUTTON_NAMES: Record<BuildingDef["kind"], string> = {
  townhall: "Ратуша",
  house: "Домик",
  school: "Школа",
  workshop: "Цех",
  tower: "Башня",
};
const BUILDING_BUTTON_ICONS: Record<BuildingDef["kind"], string> = {
  townhall: "🏰",
  house: "🏠",
  school: "🎓",
  workshop: "🛠️",
  tower: "🗼",
};
const UNIT_ROLE_ICONS: Record<UnitDef["role"], string> = {
  builder: "🐶",
  defender: "🛡️",
  ranged: "🏹",
  scout: "🐾",
  healer: "💛",
  trickster: "🦴",
};
const DIFFICULTY_NAMES: Record<DifficultyId, string> = {
  easy: "Лёгкий",
  normal: "Обычный",
  hard: "Сложный",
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

  const sfx = createSfxPlayer();
  const sprites = createSpriteLibrary(
    UNIT_DEFINITIONS.map((unit) => unit.id),
    BUILDING_DEFINITIONS.map((building) => building.id),
    TILE_TYPES,
  );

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
  resourceBar.style.padding = "6px 10px";
  resourceBar.style.color = "#fff6d8";
  resourceBar.style.background = "linear-gradient(#5a351f, #351f13)";
  resourceBar.style.borderBottom = "2px solid rgba(255, 226, 143, 0.52)";
  resourceBar.style.fontWeight = "700";
  resourceBar.style.fontSize = "14px";
  resourceBar.style.textShadow = "0 1px 2px #000";
  resourceBar.style.display = "flex";
  resourceBar.style.alignItems = "center";
  resourceBar.style.gap = "12px";
  resourceBar.style.pointerEvents = "auto";

  const resourceText = document.createElement("span");
  resourceText.style.whiteSpace = "nowrap";
  const objectiveText = document.createElement("span");
  objectiveText.style.flex = "1";
  objectiveText.style.minWidth = "0";
  objectiveText.style.overflow = "hidden";
  objectiveText.style.textOverflow = "ellipsis";
  objectiveText.style.whiteSpace = "nowrap";
  objectiveText.style.color = "#f5d998";
  objectiveText.style.fontWeight = "600";
  objectiveText.style.fontSize = "12px";

  function styleTopButton(button: HTMLButtonElement): void {
    button.type = "button";
    button.style.border = "1px solid rgba(255, 226, 143, 0.55)";
    button.style.borderRadius = "6px";
    button.style.padding = "4px 8px";
    button.style.color = "#fff6d8";
    button.style.background = "rgba(61, 36, 20, 0.94)";
    button.style.cursor = "pointer";
    button.style.font = "700 12px system-ui, sans-serif";
  }

  const muteButton = document.createElement("button");
  styleTopButton(muteButton);
  muteButton.textContent = "🔊";
  muteButton.title = "Включить или выключить звук";
  const pauseButton = document.createElement("button");
  styleTopButton(pauseButton);
  pauseButton.textContent = "⏸ Пауза";
  pauseButton.title = "Пауза";
  const menuButton = document.createElement("button");
  styleTopButton(menuButton);
  menuButton.textContent = "☰ Меню";
  menuButton.title = "Открыть меню миссий";
  resourceBar.append(resourceText, objectiveText, muteButton, pauseButton, menuButton);
  hud.appendChild(resourceBar);
  root.appendChild(hud);

  const bottomPanel = document.createElement("div");
  bottomPanel.style.position = "absolute";
  bottomPanel.style.left = "0";
  bottomPanel.style.right = "0";
  bottomPanel.style.bottom = "0";
  bottomPanel.style.zIndex = "2";
  bottomPanel.style.boxSizing = "border-box";
  bottomPanel.style.minHeight = "154px";
  bottomPanel.style.padding = "7px 10px";
  bottomPanel.style.display = "grid";
  bottomPanel.style.gridTemplateColumns = "150px minmax(190px, 1fr) 238px";
  bottomPanel.style.gap = "10px";
  bottomPanel.style.color = "#fff6d8";
  bottomPanel.style.background = "linear-gradient(#4b2d1b, #28180f)";
  bottomPanel.style.borderTop = "2px solid rgba(255, 226, 143, 0.58)";
  bottomPanel.style.fontFamily = "system-ui, sans-serif";
  bottomPanel.style.pointerEvents = "auto";

  const minimapCanvas = document.createElement("canvas");
  minimapCanvas.width = 140;
  minimapCanvas.height = 140;
  minimapCanvas.style.width = "140px";
  minimapCanvas.style.height = "140px";
  minimapCanvas.style.alignSelf = "center";
  minimapCanvas.style.border = "2px solid rgba(255, 226, 143, 0.62)";
  minimapCanvas.style.borderRadius = "4px";
  minimapCanvas.style.background = "#111";
  minimapCanvas.style.cursor = "pointer";
  const minimapContext = minimapCanvas.getContext("2d");
  if (!minimapContext) {
    throw new Error("Canvas 2D не поддерживается");
  }
  const minimapCtx: CanvasRenderingContext2D = minimapContext;
  bottomPanel.appendChild(minimapCanvas);

  const selectionPanel = document.createElement("div");
  selectionPanel.style.display = "grid";
  selectionPanel.style.gridTemplateColumns = "64px 1fr";
  selectionPanel.style.gridTemplateRows = "auto auto 1fr";
  selectionPanel.style.columnGap = "10px";
  selectionPanel.style.rowGap = "5px";
  selectionPanel.style.alignSelf = "center";
  selectionPanel.style.minWidth = "0";

  const portrait = document.createElement("div");
  portrait.style.gridRow = "1 / span 3";
  portrait.style.width = "60px";
  portrait.style.height = "60px";
  portrait.style.display = "flex";
  portrait.style.alignItems = "center";
  portrait.style.justifyContent = "center";
  portrait.style.border = "2px solid rgba(255, 226, 143, 0.5)";
  portrait.style.borderRadius = "8px";
  portrait.style.background = "rgba(29, 18, 12, 0.78)";
  portrait.style.fontSize = "34px";

  const selectionName = document.createElement("div");
  selectionName.style.fontWeight = "900";
  selectionName.style.fontSize = "15px";
  selectionName.style.overflow = "hidden";
  selectionName.style.textOverflow = "ellipsis";
  selectionName.style.whiteSpace = "nowrap";

  const hpBarOuter = document.createElement("div");
  hpBarOuter.style.height = "10px";
  hpBarOuter.style.border = "1px solid rgba(255, 226, 143, 0.45)";
  hpBarOuter.style.borderRadius = "5px";
  hpBarOuter.style.background = "rgba(18, 11, 8, 0.86)";
  hpBarOuter.style.overflow = "hidden";
  const hpBarInner = document.createElement("div");
  hpBarInner.style.height = "100%";
  hpBarInner.style.width = "0%";
  hpBarInner.style.background = "#70d66b";
  hpBarOuter.appendChild(hpBarInner);

  const selectionDescription = document.createElement("div");
  selectionDescription.style.fontSize = "12px";
  selectionDescription.style.lineHeight = "1.3";
  selectionDescription.style.color = "#f2d9a6";
  selectionPanel.append(portrait, selectionName, hpBarOuter, selectionDescription);
  bottomPanel.appendChild(selectionPanel);

  const actionPanel = document.createElement("div");
  actionPanel.style.display = "flex";
  actionPanel.style.flexDirection = "column";
  actionPanel.style.alignItems = "stretch";
  actionPanel.style.gap = "5px";
  actionPanel.style.alignSelf = "center";

  const actionButtons = document.createElement("div");
  actionButtons.style.display = "grid";
  actionButtons.style.gridTemplateColumns = "repeat(3, 70px)";
  actionButtons.style.gridAutoRows = "52px";
  actionButtons.style.gap = "5px";
  actionButtons.style.pointerEvents = "auto";
  actionPanel.appendChild(actionButtons);

  const actionStatus = document.createElement("div");
  actionStatus.style.color = "#fff6d8";
  actionStatus.style.background = "rgba(24, 15, 10, 0.62)";
  actionStatus.style.borderRadius = "4px";
  actionStatus.style.padding = "3px 7px";
  actionStatus.style.fontSize = "11px";
  actionStatus.style.minHeight = "15px";
  actionStatus.style.textShadow = "0 1px 2px #000";
  actionPanel.appendChild(actionStatus);
  bottomPanel.appendChild(actionPanel);
  root.appendChild(bottomPanel);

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

  function syncHudLayout(): void {
    const compact = viewport.width < 900;
    const tiny = viewport.width < 680;
    const minimapSize = tiny ? 88 : compact ? 96 : 140;
    const buttonWidth = compact ? 52 : 70;
    const buttonHeight = compact ? 36 : 52;
    const buttonGap = compact ? 3 : 5;
    const actionWidth = buttonWidth * 3 + buttonGap * 2;

    bottomPanel.style.minHeight = tiny ? "150px" : compact ? "112px" : "154px";
    bottomPanel.style.padding = compact ? "6px 8px" : "7px 10px";
    bottomPanel.style.gap = compact ? "7px" : "10px";
    bottomPanel.style.gridTemplateColumns = tiny
      ? `${minimapSize}px minmax(0, 1fr)`
      : `${minimapSize + 10}px minmax(${compact ? 120 : 190}px, 1fr) ${actionWidth + 14}px`;
    bottomPanel.style.gridTemplateRows = tiny ? "auto auto" : "";

    minimapCanvas.width = minimapSize;
    minimapCanvas.height = minimapSize;
    minimapCanvas.style.width = `${minimapSize}px`;
    minimapCanvas.style.height = `${minimapSize}px`;

    selectionPanel.style.gridTemplateColumns = compact ? "46px 1fr" : "64px 1fr";
    selectionPanel.style.columnGap = compact ? "7px" : "10px";
    portrait.style.width = compact ? "42px" : "60px";
    portrait.style.height = compact ? "42px" : "60px";
    portrait.style.fontSize = compact ? "24px" : "34px";
    selectionName.style.fontSize = compact ? "13px" : "15px";
    selectionDescription.style.fontSize = compact ? "10px" : "12px";

    actionPanel.style.gridColumn = tiny ? "1 / span 2" : "";
    actionPanel.style.justifySelf = tiny ? "center" : "";
    actionButtons.style.gridTemplateColumns = `repeat(3, ${buttonWidth}px)`;
    actionButtons.style.gridAutoRows = `${buttonHeight}px`;
    actionButtons.style.gap = `${buttonGap}px`;
    bottomPanel.style.setProperty("--cw-action-font-size", compact ? "10px" : "11px");
    actionStatus.style.fontSize = compact ? "10px" : "11px";
  }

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
    syncHudLayout();
  }

  function cameraViewport(): Viewport {
    const bottomHeight = bottomPanel.offsetHeight || 154;
    return {
      width: viewport.width,
      height: Math.max(120, viewport.height - bottomHeight),
    };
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
    cameraViewport().width,
    cameraViewport().height,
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
  let paused = false;
  let previousCookies = state.resources[PLAYER_FACTION].cookies;
  let previousMaterials = state.resources[PLAYER_FACTION].materials;
  const healerCooldowns = new Map<number, number>();

  function centerCameraOnPlayerStart(): void {
    const start = state.map.startPositions[0];
    camera = centerCameraAtWorld(
      camera,
      (start.x + 0.5) * TILE_SIZE,
      (start.y + 0.5) * TILE_SIZE,
      cameraViewport().width,
      cameraViewport().height,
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
    paused = false;
    pauseButton.textContent = "⏸ Пауза";
    previousCookies = state.resources[PLAYER_FACTION].cookies;
    previousMaterials = state.resources[PLAYER_FACTION].materials;
    healerCooldowns.clear();
    sfx.prime();
    sfx.play("woof");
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

  function openStartMenu(): void {
    gameStarted = false;
    paused = false;
    pauseButton.textContent = "⏸ Пауза";
    endOverlay.style.display = "none";
    startOverlay.style.display = "flex";
    renderStartMenu();
  }

  muteButton.addEventListener("click", () => {
    const muted = sfx.toggleMuted();
    muteButton.textContent = muted ? "🔇" : "🔊";
  });
  pauseButton.addEventListener("click", () => {
    if (!gameStarted || outcome !== "playing") {
      return;
    }
    paused = !paused;
    pauseButton.textContent = paused ? "▶ Дальше" : "⏸ Пауза";
    sfx.play("click");
  });
  menuButton.addEventListener("click", () => {
    sfx.play("click");
    openStartMenu();
  });

  function renderStartMenu(): void {
    const missions = listMissionDefinitions();
    const progress = loadMissionProgress();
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
      const completedDifficulty = progress[mission.id];
      button.textContent = completedDifficulty
        ? `⭐ ${mission.id}. ${mission.title} — ${DIFFICULTY_NAMES[completedDifficulty]}`
        : `${mission.id}. ${mission.title}`;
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
    startButton.addEventListener("click", () => {
      sfx.play("click");
      startMission(menuMissionId, menuDifficulty);
    });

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
    if (result === "victory") {
      rememberMissionCompletion(currentMission.id, currentDifficulty);
      sfx.play("victory");
    } else {
      sfx.play("defeat");
    }
    showEndModal(result);
  }

  function clampCurrentCamera(): void {
    camera = clampCamera(camera, cameraViewport().width, cameraViewport().height, worldWidth, worldHeight);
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

  function hudMinimapLayout() {
    return createMinimapLayout(0, 0, minimapCanvas.width, state.map);
  }

  function minimapCanvasPoint(event: MouseEvent): ScreenPoint {
    const rect = minimapCanvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function jumpCameraToMinimapPoint(x: number, y: number): void {
    const layout = hudMinimapLayout();
    const tile = minimapPointToTile(layout, x, y);
    camera = centerCameraAtWorld(
      camera,
      tile.x * TILE_SIZE,
      tile.y * TILE_SIZE,
      cameraViewport().width,
      cameraViewport().height,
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
      sfx.play("select");
      return;
    }

    const tile = screenToTile(point);
    const building = getBuildingAt(state, tile);
    if (building?.faction === PLAYER_FACTION) {
      selectedUnitIds = new Set();
      selectedBuildingId = building.id;
      sfx.play("select");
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

  function makeActionButton(label: string, onClick: () => void, enabled = true, tooltip = ""): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.title = tooltip || label;
    button.disabled = !enabled;
    button.style.width = "100%";
    button.style.height = "100%";
    button.style.boxSizing = "border-box";
    button.style.border = "1px solid rgba(255, 235, 170, 0.72)";
    button.style.borderRadius = "5px";
    button.style.padding = "3px";
    button.style.color = enabled ? "#fff6d8" : "#9f927c";
    button.style.background = enabled ? "rgba(98, 60, 28, 0.94)" : "rgba(48, 38, 30, 0.9)";
    button.style.font = "700 var(--cw-action-font-size, 11px)/1.15 system-ui, sans-serif";
    button.style.whiteSpace = "pre-line";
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

  function padActionGrid(): void {
    while (actionButtons.children.length < 9) {
      const empty = document.createElement("button");
      empty.type = "button";
      empty.disabled = true;
      empty.style.width = "100%";
      empty.style.height = "100%";
      empty.style.border = "1px solid rgba(255, 235, 170, 0.2)";
      empty.style.borderRadius = "5px";
      empty.style.background = "rgba(31, 22, 16, 0.58)";
      actionButtons.appendChild(empty);
    }
  }

  function updateSelectionPanel(units: Unit[], building: Building | null, buildingDefinition?: BuildingDef): void {
    let hpFraction = 0;
    if (units.length > 0) {
      const unit = units[0];
      const definition = getUnitDefinition(unit.defId);
      portrait.textContent = definition ? UNIT_ROLE_ICONS[definition.role] : "🐾";
      selectionName.textContent = units.length > 1
        ? `${definition?.name ?? unit.defId} и ещё ${units.length - 1}`
        : (definition?.name ?? unit.defId);
      const hp = units.reduce((sum, candidate) => sum + candidate.hp, 0);
      const maxHp = units.reduce((sum, candidate) => sum + (getUnitDefinition(candidate.defId)?.maxHp ?? 1), 0);
      hpFraction = maxHp > 0 ? hp / maxHp : 0;
      const statusText = unit.status === "tired" || unit.status === "resting"
        ? " Отдыхает и скоро снова захочет играть."
        : "";
      selectionDescription.textContent = `${definition?.description ?? "Добрый помощник."}${statusText}`;
    } else if (building && buildingDefinition) {
      portrait.textContent = BUILDING_BUTTON_ICONS[buildingDefinition.kind];
      selectionName.textContent = buildingDefinition.name;
      hpFraction = buildingDefinition.maxHp > 0 ? building.hp / buildingDefinition.maxHp : 0;
      const stateText = building.collapsed
        ? " Упаковано для перестройки."
        : building.underConstruction
          ? " Строится."
          : "";
      selectionDescription.textContent = `${buildingDefinition.description}${stateText}`;
    } else {
      portrait.textContent = "🍪";
      selectionName.textContent = "Королевство Гав";
      hpFraction = 0;
      selectionDescription.textContent = "Выбери юнита или здание, чтобы увидеть подсказку и команды.";
    }
    const percent = Math.max(0, Math.min(100, Math.round(hpFraction * 100)));
    hpBarInner.style.width = `${percent}%`;
    hpBarInner.style.background = percent > 55 ? "#70d66b" : percent > 25 ? "#ffd35d" : "#ef7c66";
  }

  function syncHud(): void {
    const resources = state.resources[PLAYER_FACTION];
    resourceText.textContent = `🍪 ${resources.cookies}   🪵 ${resources.materials}   🏠 ${resources.supplyUsed}/${resources.supplyMax}`;
    objectiveText.textContent = `${currentMission.title}: ${currentMission.victory.objectives.map(describeMissionObjective).join(" • ")}`;

    const units = selectedUnits();
    const builders = units.filter((unit) => getUnitDefinition(unit.defId)?.role === "builder");
    const building = selectedBuilding();
    const buildingDefinition = building ? getBuildingDefinition(building.defId) : undefined;
    const queueLength = building?.trainingQueue.length ?? 0;
    updateSelectionPanel(units, building, buildingDefinition);

    const signature = [
      [...selectedUnitIds].sort((a, b) => a - b).join(","),
      selectedBuildingId ?? "none",
      placementMode?.buildingDefId ?? "none",
      building?.underConstruction ? "construction" : "ready",
      building?.collapsed ? "collapsed" : "whole",
      resources.cookies,
      resources.materials,
      resources.supplyUsed,
      resources.supplyMax,
      queueLength,
    ].join("|");

    if (signature !== actionSignature) {
      actionSignature = signature;
      const buttons: HTMLButtonElement[] = [];

      if (placementMode) {
        buttons.push(
          makeActionButton(`✖
Отмена`, () => {
            placementMode = null;
            sfx.play("click");
          }, true, "Отменить размещение здания"),
        );
      } else if (builders.length > 0) {
        for (const definition of BUILDING_DEFINITIONS.filter((candidate) => candidate.faction === PLAYER_FACTION).slice(0, 9)) {
          const costText = `🍪 ${definition.cost.cookies}  🪵 ${definition.cost.materials}`;
          buttons.push(
            makeActionButton(
              `${BUILDING_BUTTON_ICONS[definition.kind]}
${BUILDING_BUTTON_NAMES[definition.kind]}`,
              () => {
                placementMode = { buildingDefId: definition.id };
                sfx.play("click");
              },
              canAfford(definition.cost),
              `${definition.name}
${costText}
${definition.description}`,
            ),
          );
        }
      } else if (building && buildingDefinition && buildingDefinition.canTrain.length > 0) {
        for (const unitDefId of buildingDefinition.canTrain.slice(0, 9)) {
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
          const costText = `🍪 ${unitDefinition.cost.cookies}  🪵 ${unitDefinition.cost.materials}  🏠 ${unitDefinition.supply}`;
          buttons.push(
            makeActionButton(
              `${UNIT_ROLE_ICONS[unitDefinition.role]}
${shortName}`,
              () => {
                state = queueUnitTraining(state, building.id, unitDefId);
                sfx.play("train");
              },
              enabled,
              `${unitDefinition.name}
${costText}
${unitDefinition.description}`,
            ),
          );
        }
      }

      actionButtons.replaceChildren(...buttons);
      padActionGrid();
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
    sfx.play("build");
  }

  function issueContextCommand(point: ScreenPoint): void {
    if (selectedUnitIds.size === 0) {
      return;
    }
    const tile = screenToTile(point);
    const targetVisible = state.fog[PLAYER_FACTION][tileIndex(state.map, tile.x, tile.y)] === "visible";
    const catTarget = targetVisible && (
      state.units.some(
        (unit) =>
          unit.faction === "cats" &&
          Math.floor(unit.pos.x + 0.5) === tile.x &&
          Math.floor(unit.pos.y + 0.5) === tile.y,
      ) || getBuildingAt(state, tile)?.faction === "cats"
    );
    state = orderContextCommand(state, [...selectedUnitIds], tile);
    sfx.play(catTarget ? "meow" : "order");
  }

  let cameraDragLast: ScreenPoint | null = null;
  let minimapDragging = false;

  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
  });

  minimapCanvas.addEventListener("mousedown", (event) => {
    if (event.button !== 0) {
      return;
    }
    const point = minimapCanvasPoint(event);
    minimapDragging = true;
    jumpCameraToMinimapPoint(point.x, point.y);
    sfx.play("click");
    event.preventDefault();
  });

  canvas.addEventListener("mousedown", (event) => {
    const point = canvasPoint(event);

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
      } else {
        issueContextCommand(point);
      }
      event.preventDefault();
    }
  });

  window.addEventListener("mousemove", (event) => {
    const point = canvasPoint(event);
    mouseScreen = point;
    if (minimapDragging) {
      const minimapPoint = minimapCanvasPoint(event);
      jumpCameraToMinimapPoint(minimapPoint.x, minimapPoint.y);
      return;
    }
    if (cameraDragLast) {
      camera = panCameraByScreenDelta(
        camera,
        point.x - cameraDragLast.x,
        point.y - cameraDragLast.y,
        cameraViewport().width,
        cameraViewport().height,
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
        cameraViewport().width,
        cameraViewport().height,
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
      cameraViewport().width,
      cameraViewport().height,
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
      if (gameStarted && outcome === "playing" && !paused) {
        const controlled = stepWithAi(state, aiState);
        state = controlled.state;
        aiState = controlled.aiState;
      }
      accumulatorSeconds -= SECONDS_PER_TICK;
    }

    updateMissionOutcome();
    updateKeyboardCamera(deltaSeconds);
    const playerResources = state.resources[PLAYER_FACTION];
    if (playerResources.cookies > previousCookies || playerResources.materials > previousMaterials) {
      sfx.play("gather");
    }
    previousCookies = playerResources.cookies;
    previousMaterials = playerResources.materials;
    for (const unit of state.units) {
      const unitDefinition = getUnitDefinition(unit.defId);
      if (unit.faction !== PLAYER_FACTION || !unitDefinition || unitDefinition.healPower <= 0) {
        continue;
      }
      const previousCooldown = healerCooldowns.get(unit.id);
      if (previousCooldown !== undefined && previousCooldown < HEALER_COOLDOWN_TICKS && unit.abilityCooldownTicks === HEALER_COOLDOWN_TICKS) {
        sfx.play("heal");
      }
      healerCooldowns.set(unit.id, unit.abilityCooldownTicks);
    }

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
    }, sprites);
    minimapCtx.clearRect(0, 0, minimapCanvas.width, minimapCanvas.height);
    drawMinimapInLayout(minimapCtx, state, camera, cameraViewport(), hudMinimapLayout());
    requestAnimationFrame(frame);
  }

  clampCurrentCamera();
  syncHud();
  renderStartMenu();
  requestAnimationFrame(frame);
}
