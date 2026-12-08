import { describe, expect, it } from "vitest";
import { createFilledMap, getTile } from "../src/sim/map";
import { findPath } from "../src/sim/pathfinding";
import type { MapDef, Vec2 } from "../src/sim/types";

function setTiles(map: MapDef, positions: Vec2[], tile: "water"): void {
  for (const pos of positions) {
    map.tiles[pos.y * map.width + pos.x] = tile;
  }
}

function verticalWall(x: number, yFrom: number, yTo: number): Vec2[] {
  const positions: Vec2[] = [];
  for (let y = yFrom; y <= yTo; y += 1) {
    positions.push({ x, y });
  }
  return positions;
}

describe("A* pathfinding", () => {
  it("находит прямую линию и включает старт с целью", () => {
    const map = createFilledMap(8, 8);
    expect(findPath(map, { x: 1, y: 1 }, { x: 5, y: 1 })).toEqual([
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
      { x: 4, y: 1 },
      { x: 5, y: 1 },
    ]);
  });

  it("прокладывает путь в обход воды", () => {
    const map = createFilledMap(7, 6);
    setTiles(map, verticalWall(3, 0, 4), "water");

    const path = findPath(map, { x: 1, y: 2 }, { x: 5, y: 2 });
    expect(path.length).toBeGreaterThan(0);
    expect(path[0]).toEqual({ x: 1, y: 2 });
    expect(path[path.length - 1]).toEqual({ x: 5, y: 2 });
    expect(path.every((pos) => getTile(map, pos) !== "water")).toBe(true);
    expect(path.some((pos) => pos.x === 3 && pos.y === 5)).toBe(true);
  });

  it("возвращает пустой массив для недостижимой цели", () => {
    const map = createFilledMap(6, 6);
    setTiles(map, verticalWall(3, 0, 5), "water");

    expect(findPath(map, { x: 1, y: 2 }, { x: 5, y: 2 })).toEqual([]);
    expect(findPath(map, { x: 1, y: 2 }, { x: 3, y: 2 })).toEqual([]);
    expect(findPath(map, { x: -1, y: 2 }, { x: 5, y: 2 })).toEqual([]);
  });

  it("не срезает угол по диагонали рядом с водой", () => {
    const map = createFilledMap(3, 3);
    setTiles(map, [{ x: 1, y: 0 }], "water");

    expect(findPath(map, { x: 0, y: 0 }, { x: 1, y: 1 })).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ]);
  });

  it("не срезает угол по диагонали рядом со зданием", () => {
    const map = createFilledMap(3, 3);
    const blocked = new Set([1]);

    expect(findPath(map, { x: 0, y: 0 }, { x: 1, y: 1 }, blocked)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ]);
  });

  it("детерминированно возвращает один и тот же путь", () => {
    const map = createFilledMap(12, 12);
    setTiles(map, verticalWall(5, 1, 10), "water");
    const first = findPath(map, { x: 2, y: 6 }, { x: 9, y: 6 });
    const second = findPath(map, { x: 2, y: 6 }, { x: 9, y: 6 });
    expect(second).toEqual(first);
  });
});
