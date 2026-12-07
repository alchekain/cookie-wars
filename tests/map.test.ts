import { describe, expect, it } from "vitest";
import {
  createDemoMap,
  createFilledMap,
  getTile,
  inBounds,
  isWalkable,
  tileIndex,
} from "../src/sim/map";
import { findPath } from "../src/sim/pathfinding";

describe("карта M1", () => {
  it("создаёт демо-карту 64x64 с корректным количеством тайлов", () => {
    const map = createDemoMap();
    expect(map.width).toBe(64);
    expect(map.height).toBe(64);
    expect(map.tiles).toHaveLength(64 * 64);
    expect(new Set(map.tiles)).toEqual(new Set(["grass", "road", "water", "cookies", "materials"]));
  });

  it("проверяет границы и lookup тайлов", () => {
    const map = createFilledMap(4, 3);
    expect(inBounds(map, 0, 0)).toBe(true);
    expect(inBounds(map, 3, 2)).toBe(true);
    expect(inBounds(map, 4, 2)).toBe(false);
    expect(inBounds(map, 0, 3)).toBe(false);
    expect(inBounds(map, -1, 0)).toBe(false);
    expect(inBounds(map, 1.5, 1)).toBe(false);
    expect(tileIndex(map, 2, 1)).toBe(6);
    expect(tileIndex(map, 4, 1)).toBe(-1);
    expect(getTile(map, { x: 0, y: 0 })).toBe("grass");
    expect(getTile(map, { x: 99, y: 99 })).toBeNull();
  });

  it("различает проходимые и непроходимые тайлы", () => {
    const map = createFilledMap(3, 3);
    map.tiles[0] = "water";
    map.tiles[1] = "road";
    map.tiles[2] = "cookies";
    map.tiles[3] = "materials";

    expect(isWalkable(map, { x: 0, y: 0 })).toBe(false);
    expect(isWalkable(map, { x: 1, y: 0 })).toBe(true);
    expect(isWalkable(map, { x: 2, y: 0 })).toBe(true);
    expect(isWalkable(map, { x: 0, y: 1 })).toBe(true);
    expect(isWalkable(map, { x: 1, y: 1 })).toBe(true);
    expect(isWalkable(map, { x: -1, y: 1 })).toBe(false);
  });

  it("демо-карта содержит воду, дороги и ресурсные кластеры у обоих углов", () => {
    const map = createDemoMap();
    expect(map.tiles).toContain("water");
    expect(map.tiles).toContain("road");

    const countInRegion = (type: string, minX: number, maxX: number, minY: number, maxY: number) => {
      let count = 0;
      for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          if (map.tiles[y * map.width + x] === type) {
            count += 1;
          }
        }
      }
      return count;
    };

    const dogsCookies = countInRegion("cookies", 0, 19, 0, 19);
    const dogsMaterials = countInRegion("materials", 0, 19, 0, 19);
    const catsCookies = countInRegion("cookies", 44, 63, 44, 63);
    const catsMaterials = countInRegion("materials", 44, 63, 44, 63);
    expect(dogsCookies).toBeGreaterThan(0);
    expect(dogsMaterials).toBeGreaterThan(0);
    expect(catsCookies).toBe(dogsCookies);
    expect(catsMaterials).toBe(dogsMaterials);
  });

  it("стартовые позиции проходимы и соединены дорогой через реку", () => {
    const map = createDemoMap();
    const [dogsStart, catsStart] = map.startPositions;
    expect(isWalkable(map, dogsStart)).toBe(true);
    expect(isWalkable(map, catsStart)).toBe(true);
    expect(findPath(map, dogsStart, catsStart).length).toBeGreaterThan(0);
  });
});
