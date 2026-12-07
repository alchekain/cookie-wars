import type { FogState, Vec2 } from "./types";

export interface VisionSource {
  pos: Vec2;
  /** Радиус обзора в тайлах. */
  radius: number;
}

/** Создаёт полностью скрытый туман войны для одной фракции. */
export function createFogGrid(width: number, height: number): FogState[] {
  return new Array<FogState>(width * height).fill("hidden");
}

/**
 * Обновляет туман одной фракции по позициям юнитов/зданий и их радиусам обзора.
 * Тайлы, которые больше не видны, переходят из visible в explored.
 */
export function updateFog(
  width: number,
  height: number,
  current: readonly FogState[],
  sources: readonly VisionSource[],
): FogState[] {
  if (current.length !== width * height) {
    throw new Error(`Некорректный размер тумана войны: ${current.length}, ожидалось ${width * height}`);
  }

  const next: FogState[] = current.map((state) => (state === "visible" ? "explored" : state));

  for (const source of sources) {
    if (!Number.isFinite(source.radius) || source.radius < 0) {
      continue;
    }

    const centerX = source.pos.x;
    const centerY = source.pos.y;
    const radiusSquared = source.radius * source.radius;
    const minX = Math.max(0, Math.floor(centerX - source.radius));
    const maxX = Math.min(width - 1, Math.ceil(centerX + source.radius));
    const minY = Math.max(0, Math.floor(centerY - source.radius));
    const maxY = Math.min(height - 1, Math.ceil(centerY + source.radius));

    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const dx = x - centerX;
        const dy = y - centerY;
        if (dx * dx + dy * dy <= radiusSquared + 1e-10) {
          next[y * width + x] = "visible";
        }
      }
    }
  }

  return next;
}
