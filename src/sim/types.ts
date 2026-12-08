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

/** Состояние конкретного юнита в симуляции. */
export interface Unit {
  id: number;
  defId: string;
  faction: Faction;
  pos: Vec2;
  hp: number;
  status: UnitStatus;
  /** Цель приказа (точка на карте), если есть. */
  target: Vec2 | null;
  /** Текущий маршрут в тайловых координатах, включая стартовый тайл. */
  path?: Vec2[];
  /** Индекс следующей точки маршрута, к которой движется юнит. */
  pathIndex?: number;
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
}

/** Ресурсы игрока. */
export interface PlayerResources {
  cookies: number;
  materials: number;
}

/** Полное состояние симуляции на текущий тик. */
export interface GameState {
  /** Номер тика (20 тиков = 1 секунда). Растёт строго на 1 за step(). */
  tick: number;
  map: MapDef;
  units: Unit[];
  buildings: Building[];
  /** Ресурсы по фракциям. */
  resources: Record<Faction, PlayerResources>;
  /** Туман войны по фракциям: массив длины width * height, row-major. */
  fog: Record<Faction, FogState[]>;
}
