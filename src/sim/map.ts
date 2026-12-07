import type { MapDef, TileType, Vec2 } from "./types";

export const DEMO_MAP_SIZE = 64;

/** Создаёт прямоугольную карту, заполненную одним типом тайлов. */
export function createFilledMap(
  width: number,
  height: number,
  fill: TileType = "grass",
  id = "test-map",
): MapDef {
  return {
    id,
    name: id,
    width,
    height,
    tiles: new Array<TileType>(width * height).fill(fill),
    startPositions: [
      { x: 1, y: 1 },
      { x: width - 2, y: height - 2 },
    ],
  };
}

/** Проверяет, что целая тайловая координата находится внутри карты. */
export function inBounds(map: MapDef, x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < map.width && y < map.height;
}

/** Индекс тайла в row-major массиве либо -1 вне карты. */
export function tileIndex(map: MapDef, x: number, y: number): number {
  return inBounds(map, x, y) ? y * map.width + x : -1;
}

/** Возвращает тип тайла либо null вне карты. */
export function getTile(map: MapDef, pos: Vec2): TileType | null {
  const index = tileIndex(map, pos.x, pos.y);
  return index >= 0 ? map.tiles[index] : null;
}

/** В M1 непроходима только вода; ресурсы и дороги проходимы. */
export function isTileTypeWalkable(tile: TileType): boolean {
  return tile !== "water";
}

/** Проверяет проходимость тайла с учётом границ карты. */
export function isWalkable(map: MapDef, pos: Vec2): boolean {
  const tile = getTile(map, pos);
  return tile !== null && isTileTypeWalkable(tile);
}

function setTile(map: MapDef, x: number, y: number, tile: TileType): void {
  const index = tileIndex(map, x, y);
  if (index >= 0) {
    map.tiles[index] = tile;
  }
}

function paintPond(map: MapDef, centerX: number, centerY: number, radius: number): void {
  for (let y = centerY - radius; y <= centerY + radius; y += 1) {
    for (let x = centerX - radius; x <= centerX + radius; x += 1) {
      const dx = x - centerX;
      const dy = y - centerY;
      if (dx * dx + dy * dy <= radius * radius) {
        setTile(map, x, y, "water");
      }
    }
  }
}

const RESOURCE_CLUSTER_OFFSETS: Vec2[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: -1, y: 1 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
  { x: 0, y: 2 },
];

function paintResourceCluster(
  map: MapDef,
  centerX: number,
  centerY: number,
  tile: Extract<TileType, "cookies" | "materials">,
): void {
  for (const offset of RESOURCE_CLUSTER_OFFSETS) {
    setTile(map, centerX + offset.x, centerY + offset.y, tile);
  }
}

function paintMirroredResourceClusters(map: MapDef): void {
  const clusters: Array<{ x: number; y: number; tile: Extract<TileType, "cookies" | "materials"> }> = [
    { x: 9, y: 7, tile: "cookies" },
    { x: 5, y: 12, tile: "materials" },
  ];

  for (const cluster of clusters) {
    paintResourceCluster(map, cluster.x, cluster.y, cluster.tile);
    for (const offset of RESOURCE_CLUSTER_OFFSETS) {
      setTile(
        map,
        map.width - 1 - (cluster.x + offset.x),
        map.height - 1 - (cluster.y + offset.y),
        cluster.tile,
      );
    }
  }
}

function paintRiver(map: MapDef): void {
  for (let y = 0; y < map.height; y += 1) {
    const centerX = 31 + Math.round(3 * Math.sin(y / 6));
    for (let dx = -1; dx <= 1; dx += 1) {
      setTile(map, centerX + dx, y, "water");
    }
  }
}

function paintRoads(map: MapDef): void {
  for (let x = 4; x <= 59; x += 1) {
    setTile(map, x, 14, "road");
    setTile(map, x, 49, "road");
  }

  for (let y = 4; y <= 49; y += 1) {
    setTile(map, 6, y, "road");
  }
  for (let y = 14; y <= 59; y += 1) {
    setTile(map, 57, y, "road");
  }

  for (let x = 6; x <= 11; x += 1) {
    setTile(map, x, 5, "road");
  }
  for (let x = 52; x <= 57; x += 1) {
    setTile(map, x, 58, "road");
  }
}

/**
 * Детерминированная демо-карта M1: извилистая река, два пруда,
 * дороги с мостами и зеркальные ресурсные кластеры у обоих углов.
 */
export function createDemoMap(): MapDef {
  const map = createFilledMap(DEMO_MAP_SIZE, DEMO_MAP_SIZE, "grass", "m1-demo");
  map.name = "Демо-лужайка";

  paintRiver(map);
  paintPond(map, 16, 35, 4);
  paintPond(map, 47, 28, 4);
  paintPond(map, 41, 12, 2);
  paintPond(map, 22, 51, 2);
  paintMirroredResourceClusters(map);
  paintRoads(map);

  map.startPositions = [
    { x: 5, y: 5 },
    { x: 58, y: 58 },
  ];
  return map;
}
