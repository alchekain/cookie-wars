/**
 * Базовые типы чистой детерминированной симуляции.
 *
 * ВАЖНО: этот каталог (src/sim/) не имеет права импортировать
 * window, document, Canvas, аудио или любые DOM/API браузера.
 * См. AGENTS.md.
 */

/** Фракции-антагонисты: добрые пёсики против добрых котиков. */
export type Faction = "dogs" | "cats";

/** Шесть боевых ролей юнитов (по одной на каждый юнит двух фракций). */
export type UnitRole =
  | "builder"
  | "defender"
  | "ranged"
  | "scout"
  | "healer"
  | "trickster";

/** Типы тайлов карты. */
export type TileType = "grass" | "road" | "water" | "cookies" | "materials";

/** Состояние тумана войны для конкретного тайла. */
export type FogState = "hidden" | "explored" | "visible";

/**
 * Статус юнита. В игре НЕТ смертей: при 0 HP юнит получает
 * статус "tired" и уходит отдыхать ("resting").
 */
export type UnitStatus =
  | "idle"
  | "moving"
  | "working"
  | "resting"
  | "tired";

/** Точка/вектор в тайловых координатах. */
export interface Vec2 {
  x: number;
  y: number;
}

/** Цена в игровых ресурсах. */
export interface Cost {
  cookies: number;
  materials: number;
}

/** Тип добываемого ресурса. */
export type ResourceType = keyof Cost;

/** Опредение юнита (статика из src/data/units.json). */
export interface UnitDef {
  /** Уникальный id, например "dog_builder". */
  id: string;
  faction: Faction;
  role: UnitRole;
  /** Русское название, например "Пёсик-Строитель". */
  name: string;
  description: string;
  maxHp: number;
  /** Скорость передвижения, тайлов в секунду. */
  speed: number;
  /** Сила атаки (0 у мирных юнитов). */
  attack: number;
  /** Дальность атаки в тайлах. */
  attackRange: number;
  armor: number;
  /** Сколько ресурсов юнит несёт за один раз. */
  carryCapacity: number;
  /** Скорость сбора ресурсов за тик. */
  gatherRate: number;
  /** Сила лечения за тик (0, если юнит не лечит). */
  healPower: number;
  cost: Cost;
  /** Сколько supply занимает юнит. */
  supply: number;
  /** Время найма в тиках (20 тиков = 1 секунда). */
  buildTimeTicks: number;
}

/** Виды зданий (по 2 фракции на каждый вид). */
export type BuildingKind =
  | "townhall"
  | "house"
  | "school"
  | "workshop"
  | "tower";

/** Определение здания (статика из src/data/buildings.json). */
export interface BuildingDef {
  /** Уникальный id, например "dog_townhall". */
  id: string;
  faction: Faction;
  kind: BuildingKind;
  /** Русское название, например "Собачья Ратуша". */
  name: string;
  description: string;
  maxHp: number;
  /** Размер здания в тайлах (ширина, высота). */
  size: Vec2;
  cost: Cost;
  /** Сколько supply даёт здание жителям. */
  supplyProvided: number;
  /** Id юнитов, которых можно нанимать в этом здании. */
  canTrain: string[];
  /** Время постройки в тиках. */
  buildTimeTicks: number;
  /** Можно ли сносить сюда собранные ресурсы. */
  isResourceDropOff: boolean;
  /** Сила мягкого выстрела здания (0 у небоевых зданий). */
  attack: number;
  /** Дальность выстрела здания в тайлах. */
  attackRange: number;
  /** Перезарядка выстрела здания в тиках. */
  attackCooldownTicks: number;
}

/** Определение карты (тайлы хранятся построчно, row-major). */
export interface MapDef {
  id: string;
  name: string;
  /** Ширина карты в тайлах (в базовом сценарии — 64). */
  width: number;
  /** Высота карты в тайлах (в базовом сценарии — 64). */
  height: number;
  tiles: TileType[];
  /** Стартовые позиции игроков (индекс = индексу игрока). */
  startPositions: Vec2[];
}

/** Ресурс, который юнит несёт к складу. */
export interface Cargo {
  type: ResourceType;
  amount: number;
}

export type HarvestOrderPhase = "toResource" | "gathering" | "toDropOff";
export type ConstructOrderPhase = "toSite" | "constructing";
export type RestOrderPhase = "toHome" | "recovering";

/** Автономный цикл добычи ресурса и возврата его к складу. */
export interface HarvestOrder {
  type: "harvest";
  resourceType: Extract<ResourceType, "cookies" | "materials">;
  resourcePos: Vec2;
  phase: HarvestOrderPhase;
  gatherTicksRemaining: number;
  dropOffId: number | null;
}

/** Приказ строителю достроить конкретное здание. */
export interface ConstructOrder {
  type: "construct";
  buildingId: number;
  phase: ConstructOrderPhase;
}

/** Приказ простого перемещения. */
export interface MoveOrder {
  type: "move";
  target: Vec2;
}

/** Приказ дружеской атаки мягкими снарядами по юниту или зданию. */
export interface AttackOrder {
  type: "attack";
  targetKind: "unit" | "building";
  targetId: number;
}

/** Внутренний приказ уставшему юниту вернуться домой и восстановиться. */
export interface RestOrder {
  type: "rest";
  homeId: number | null;
  phase: RestOrderPhase;
}

export type UnitOrder = MoveOrder | HarvestOrder | ConstructOrder | AttackOrder | RestOrder;

/** Состояние конкретного юнита в симуляции. */
export interface Unit {
  id: number;
  defId: string;
  faction: Faction;
  pos: Vec2;
  hp: number;
  status: UnitStatus;
  /** Цель текущего перемещения (точка на карте), если есть. */
  target: Vec2 | null;
  /** Текущий маршрут в тайловых координатах, включая стартовый тайл. */
  path?: Vec2[];
  /** Индекс следующей точки маршрута, к которой движется юнит. */
  pathIndex?: number;
  /** Ресурс в руках юнита. */
  cargo: Cargo | null;
  /** Текущий высокоуровневый приказ юнита. */
  order: UnitOrder | null;
  /** Тики до следующей атаки. */
  attackCooldownTicks: number;
  /** Тики до следующего применения особой роли. */
  abilityCooldownTicks: number;
  /** Тик, до которого действует замедление от игровой ловушки. */
  slowUntilTick: number;
  /** Множитель скорости, пока активно замедление. */
  slowMultiplier: number;
  /** Индивидуальный множитель скорости сбора (используется ИИ). */
  gatherRateMultiplier?: number;
}

/** Один элемент очереди найма в здании. */
export interface TrainingJob {
  unitDefId: string;
  remainingTicks: number;
}

/** Состояние конкретного здания в симуляции. */
export interface Building {
  id: number;
  defId: string;
  faction: Faction;
  /** Левый верхний тайл здания. */
  pos: Vec2;
  hp: number;
  /** Прогресс постройки, 0..1. */
  buildProgress: number;
  /** Здание ещё строится и не даёт supply/найм до завершения. */
  underConstruction: boolean;
  /** Детерминированная очередь найма; тикает только первый элемент. */
  trainingQueue: TrainingJob[];
  /** Тики до следующего выстрела боевого здания. */
  attackCooldownTicks: number;
  /** Здание аккуратно сложено после проигрыша и больше не работает. */
  collapsed: boolean;
  /** Тики до чистого убирания упакованного здания с карты. */
  collapseTicksRemaining: number;
}

/** Видимый мягкий снаряд: мячик или бумажный шарик. */
export interface Projectile {
  id: number;
  faction: Faction;
  source: Vec2;
  target: Vec2;
  targetKind: "unit" | "building";
  targetId: number;
  createdTick: number;
  impactTick: number;
  damage: number;
}

/** Временная добрая ловушка хитрюги: косточка или клубок. */
export interface Trap {
  id: number;
  faction: Faction;
  pos: Vec2;
  remainingTicks: number;
  slowTicks: number;
  slowMultiplier: number;
}

/** Экономика фракции: ресурсы и занятый/доступный лимит жителей. */
export interface PlayerResources {
  cookies: number;
  materials: number;
  supplyUsed: number;
  supplyMax: number;
}

/** Накопленные дружеские боевые достижения фракции за всю миссию. */
export interface FactionCombatStats {
  /** Сколько вражеских юнитов устало и ушло отдыхать. */
  tiredEnemyUnits: number;
  /** Сколько вражеских зданий аккуратно сложилось. */
  collapsedEnemyBuildings: number;
}

export type DifficultyId = "easy" | "normal" | "hard";

/** Настройки одного уровня сложности ИИ. */
export interface DifficultyDef {
  id: DifficultyId;
  name: string;
  gatherSpeedMultiplier: number;
  workerCap: number;
  buildCadenceTicks: number;
  initialWaveDelayTicks: number;
  waveIntervalTicks: number;
  waveSize: number;
}

/** Прямоугольная или круглая область ландшафта в миссии. */
export interface MissionTerrainRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MissionTerrainCircle {
  x: number;
  y: number;
  radius: number;
}

export interface MissionResourceCluster {
  type: Extract<ResourceType, "cookies" | "materials">;
  x: number;
  y: number;
}

export interface MissionMapSpec {
  width: number;
  height: number;
  playerStart: Vec2;
  aiStart: Vec2;
  waterRects: MissionTerrainRect[];
  waterCircles: MissionTerrainCircle[];
  roads: MissionTerrainRect[];
  resourceClusters: MissionResourceCluster[];
}

export interface MissionEntityPlacement {
  defId: string;
  x: number;
  y: number;
}

export type MissionObjective =
  | { type: "resources"; cookies: number; materials: number }
  | { type: "buildingCount"; kind: BuildingKind; count: number }
  | { type: "unitCount"; role: UnitRole; count: number }
  | { type: "visibleTiles"; count: number }
  | { type: "tiredEnemyUnits"; count: number }
  | { type: "collapsedEnemyBuildings"; count: number }
  | { type: "enemyBuildingsRemaining"; count: number };

export interface MissionDefinition {
  id: string;
  title: string;
  briefing: string;
  playerFaction: Faction;
  aiFaction: Faction;
  aiDifficulty: DifficultyId;
  map: MissionMapSpec;
  startingResources: Record<Faction, Cost>;
  startingUnits: MissionEntityPlacement[];
  startingBuildings: MissionEntityPlacement[];
  victory: {
    title: string;
    text: string;
    objectives: MissionObjective[];
  };
  defeat: {
    type: "townhall" | "units";
    title: string;
    text: string;
  };
}

/** Полное состояние симуляции на текущий тик. */
export interface GameState {
  /** Номер тика (20 тиков = 1 секунда). Растёт строго на 1 за step(). */
  tick: number;
  map: MapDef;
  units: Unit[];
  buildings: Building[];
  /** Ресурсы и supply по фракциям. */
  resources: Record<Faction, PlayerResources>;
  /** Туман войны по фракциям: массив длины width * height, row-major. */
  fog: Record<Faction, FogState[]>;
  /** Летящие мягкие снаряды текущей симуляции. */
  projectiles: Projectile[];
  /** Активные игровые ловушки хитрюг. */
  traps: Trap[];
  /** Накопленная статистика мягких боевых целей миссии по фракциям. */
  combatStats: Record<Faction, FactionCombatStats>;
}
