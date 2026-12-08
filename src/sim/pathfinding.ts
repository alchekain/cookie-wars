import { inBounds, isWalkable } from "./map";
import type { MapDef, Vec2 } from "./types";

const ORTHOGONAL_COST = 1;
const DIAGONAL_COST = Math.SQRT2;
const EPSILON = 1e-10;

interface HeapEntry {
  index: number;
  f: number;
  h: number;
  serial: number;
}

class MinHeap {
  private readonly entries: HeapEntry[] = [];

  get size(): number {
    return this.entries.length;
  }

  push(entry: HeapEntry): void {
    this.entries.push(entry);
    let index = this.entries.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.compare(parent, index) <= 0) {
        break;
      }
      this.swap(parent, index);
      index = parent;
    }
  }

  pop(): HeapEntry | undefined {
    if (this.entries.length === 0) {
      return undefined;
    }
    const first = this.entries[0];
    const last = this.entries.pop();
    if (this.entries.length > 0 && last) {
      this.entries[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < this.entries.length && this.compare(left, smallest) < 0) {
          smallest = left;
        }
        if (right < this.entries.length && this.compare(right, smallest) < 0) {
          smallest = right;
        }
        if (smallest === index) {
          break;
        }
        this.swap(index, smallest);
        index = smallest;
      }
    }
    return first;
  }

  private compare(a: number, b: number): number {
    const left = this.entries[a];
    const right = this.entries[b];
    if (left.f !== right.f) {
      return left.f - right.f;
    }
    if (left.h !== right.h) {
      return left.h - right.h;
    }
    return left.serial - right.serial;
  }

  private swap(a: number, b: number): void {
    const temp = this.entries[a];
    this.entries[a] = this.entries[b];
    this.entries[b] = temp;
  }
}

function heuristic(a: Vec2, b: Vec2): number {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  return Math.max(dx, dy) + (DIAGONAL_COST - ORTHOGONAL_COST) * Math.min(dx, dy);
}

function reconstructPath(map: MapDef, parents: number[], goalIndex: number): Vec2[] {
  const reversed: Vec2[] = [];
  let cursor = goalIndex;
  while (cursor >= 0) {
    reversed.push({ x: cursor % map.width, y: Math.floor(cursor / map.width) });
    cursor = parents[cursor];
  }
  return reversed.reverse();
}

const NEIGHBORS: ReadonlyArray<Vec2> = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: -1 },
];

/**
 * Находит кратчайший путь по сетке в восьми направлениях.
 * Координаты пути — целые тайлы; старт и цель включены в результат.
 * Диагональный шаг запрещён, если он «срезает угол» рядом с непроходимым тайлом.
 */
export function findPath(
  map: MapDef,
  start: Vec2,
  goal: Vec2,
  blockedTiles?: ReadonlySet<number>,
): Vec2[] {
  const from = { x: Math.floor(start.x), y: Math.floor(start.y) };
  const to = { x: Math.floor(goal.x), y: Math.floor(goal.y) };

  if (!inBounds(map, from.x, from.y) || !inBounds(map, to.x, to.y)) {
    return [];
  }
  const goalBlocked = blockedTiles?.has(to.y * map.width + to.x) ?? false;
  if (!isWalkable(map, from) || !isWalkable(map, to) || goalBlocked) {
    return [];
  }
  if (from.x === to.x && from.y === to.y) {
    return [from];
  }

  const nodeCount = map.width * map.height;
  const startIndex = from.y * map.width + from.x;
  const goalIndex = to.y * map.width + to.x;
  const gScore = new Array<number>(nodeCount).fill(Number.POSITIVE_INFINITY);
  const parents = new Array<number>(nodeCount).fill(-1);
  const closed = new Array<boolean>(nodeCount).fill(false);
  const open = new MinHeap();
  let serial = 0;

  gScore[startIndex] = 0;
  open.push({ index: startIndex, f: heuristic(from, to), h: heuristic(from, to), serial });
  serial += 1;

  while (open.size > 0) {
    const currentEntry = open.pop();
    if (!currentEntry) {
      break;
    }
    const currentIndex = currentEntry.index;
    if (closed[currentIndex]) {
      continue;
    }
    closed[currentIndex] = true;

    if (currentIndex === goalIndex) {
      return reconstructPath(map, parents, goalIndex);
    }

    const current = {
      x: currentIndex % map.width,
      y: Math.floor(currentIndex / map.width),
    };

    for (const offset of NEIGHBORS) {
      const next = { x: current.x + offset.x, y: current.y + offset.y };
      const nextIndex = next.y * map.width + next.x;
      if (
        !inBounds(map, next.x, next.y) ||
        !isWalkable(map, next) ||
        (blockedTiles?.has(nextIndex) ?? false)
      ) {
        continue;
      }

      const diagonal = offset.x !== 0 && offset.y !== 0;
      if (diagonal) {
        const horizontal = { x: current.x + offset.x, y: current.y };
        const vertical = { x: current.x, y: current.y + offset.y };
        const horizontalIndex = horizontal.y * map.width + horizontal.x;
        const verticalIndex = vertical.y * map.width + vertical.x;
        const horizontalOpen =
          inBounds(map, horizontal.x, horizontal.y) &&
          isWalkable(map, horizontal) &&
          !(blockedTiles?.has(horizontalIndex) ?? false);
        const verticalOpen =
          inBounds(map, vertical.x, vertical.y) &&
          isWalkable(map, vertical) &&
          !(blockedTiles?.has(verticalIndex) ?? false);
        if (!horizontalOpen || !verticalOpen) {
          continue;
        }
      }

      const stepCost = diagonal ? DIAGONAL_COST : ORTHOGONAL_COST;
      const tentativeG = gScore[currentIndex] + stepCost;
      if (tentativeG + EPSILON < gScore[nextIndex]) {
        gScore[nextIndex] = tentativeG;
        parents[nextIndex] = currentIndex;
        const h = heuristic(next, to);
        open.push({ index: nextIndex, f: tentativeG + h, h, serial });
        serial += 1;
      }
    }
  }

  return [];
}
