import type { TileType } from "../sim/types";

export type SpriteCategory = "units" | "buildings" | "tiles";

type SpriteStatus = "loading" | "loaded" | "missing";

interface SpriteEntry {
  image: HTMLImageElement;
  status: SpriteStatus;
}

/**
 * Необязательные PNG-спрайты. Если файла нет, рендер молча использует
 * существующие canvas-фигуры: ошибки загрузки не выводятся в консоль вручную.
 */
export class SpriteLibrary {
  private readonly entries = new Map<string, SpriteEntry>();

  preload(unitIds: readonly string[], buildingIds: readonly string[], tileTypes: readonly TileType[]): void {
    for (const id of unitIds) {
      this.load("units", id);
    }
    for (const id of buildingIds) {
      this.load("buildings", id);
    }
    for (const id of tileTypes) {
      this.load("tiles", id);
    }
  }

  get(category: SpriteCategory, id: string): HTMLImageElement | null {
    const entry = this.entries.get(`${category}/${id}`);
    return entry?.status === "loaded" ? entry.image : null;
  }

  private load(category: SpriteCategory, id: string): void {
    const key = `${category}/${id}`;
    if (this.entries.has(key)) {
      return;
    }
    const image = new Image();
    const entry: SpriteEntry = { image, status: "loading" };
    this.entries.set(key, entry);
    image.onload = () => {
      entry.status = "loaded";
    };
    image.onerror = () => {
      entry.status = "missing";
    };
    image.src = `/assets/${category}/${id}.png`;
  }
}

export function createSpriteLibrary(
  unitIds: readonly string[],
  buildingIds: readonly string[],
  tileTypes: readonly TileType[],
): SpriteLibrary {
  const sprites = new SpriteLibrary();
  sprites.preload(unitIds, buildingIds, tileTypes);
  return sprites;
}
