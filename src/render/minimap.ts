import type { Camera } from "./camera";
import { TILE_SIZE } from "./constants";
import { tileColor, type Viewport } from "./renderer";
import { getBuildingDefinition } from "../sim/engine";
import type { GameState, MapDef, Vec2 } from "../sim/types";

export interface MinimapLayout {
  x: number;
  y: number;
  size: number;
  scale: number;
}

const MINIMAP_MARGIN = 12;
const PLAYER_FACTION = "dogs" as const;

export function createMinimapLayout(x: number, y: number, size: number, map: MapDef): MinimapLayout {
  return {
    x,
    y,
    size,
    scale: size / Math.max(map.width, map.height),
  };
}

export function getMinimapLayout(viewport: Viewport, map: MapDef): MinimapLayout {
  const size = Math.max(112, Math.min(168, Math.floor(Math.min(viewport.width, viewport.height) * 0.22)));
  return createMinimapLayout(viewport.width - size - MINIMAP_MARGIN, viewport.height - size - MINIMAP_MARGIN, size, map);
}

export function isInsideMinimap(layout: MinimapLayout, x: number, y: number): boolean {
  return x >= layout.x && x <= layout.x + layout.size && y >= layout.y && y <= layout.y + layout.size;
}

/** Переводит точку миникарты в дробные тайловые координаты. */
export function minimapPointToTile(layout: MinimapLayout, x: number, y: number): Vec2 {
  return {
    x: (x - layout.x) / layout.scale,
    y: (y - layout.y) / layout.scale,
  };
}

/** Рисует интерактивную миникарту в явно заданной области. */
export function drawMinimapInLayout(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  camera: Camera,
  viewport: Viewport,
  layout: MinimapLayout,
): void {
  const map = state.map;

  ctx.save();
  ctx.fillStyle = "rgba(20, 16, 12, 0.82)";
  ctx.fillRect(layout.x - 4, layout.y - 4, layout.size + 8, layout.size + 8);

  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      const drawX = layout.x + x * layout.scale;
      const drawY = layout.y + y * layout.scale;
      const drawSize = Math.ceil(layout.scale);
      ctx.fillStyle = tileColor(map.tiles[y * map.width + x], x, y);
      ctx.fillRect(drawX, drawY, drawSize, drawSize);

      const fog = state.fog.dogs[y * map.width + x];
      if (fog !== "visible") {
        ctx.fillStyle = fog === "hidden" ? "#000000" : "rgba(0, 0, 0, 0.42)";
        ctx.fillRect(drawX, drawY, drawSize, drawSize);
      }
    }
  }

  for (const building of state.buildings) {
    const definition = getBuildingDefinition(building.defId);
    if (!definition) {
      continue;
    }
    const centerX = building.pos.x + definition.size.x / 2;
    const centerY = building.pos.y + definition.size.y / 2;
    const fogX = Math.max(0, Math.min(map.width - 1, Math.floor(centerX)));
    const fogY = Math.max(0, Math.min(map.height - 1, Math.floor(centerY)));
    if (building.faction !== PLAYER_FACTION && state.fog.dogs[fogY * map.width + fogX] === "hidden") {
      continue;
    }
    ctx.fillStyle = building.faction === "dogs" ? "#b86f32" : "#9064bd";
    ctx.fillRect(
      layout.x + building.pos.x * layout.scale,
      layout.y + building.pos.y * layout.scale,
      Math.max(2, definition.size.x * layout.scale),
      Math.max(2, definition.size.y * layout.scale),
    );
  }

  for (const unit of state.units) {
    const tileX = Math.round(unit.pos.x);
    const tileY = Math.round(unit.pos.y);
    const fogIndex = tileY * map.width + tileX;
    if (unit.faction !== PLAYER_FACTION && state.fog.dogs[fogIndex] !== "visible") {
      continue;
    }
    ctx.fillStyle = unit.faction === "dogs" ? "#ffd166" : "#d7a8ff";
    ctx.beginPath();
    ctx.arc(
      layout.x + (unit.pos.x + 0.5) * layout.scale,
      layout.y + (unit.pos.y + 0.5) * layout.scale,
      Math.max(1.5, layout.scale * 0.8),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  const cameraTileLeft = camera.x / TILE_SIZE;
  const cameraTileTop = camera.y / TILE_SIZE;
  const cameraTileRight = cameraTileLeft + viewport.width / camera.zoom / TILE_SIZE;
  const cameraTileBottom = cameraTileTop + viewport.height / camera.zoom / TILE_SIZE;
  const clippedLeft = Math.max(0, cameraTileLeft);
  const clippedTop = Math.max(0, cameraTileTop);
  const clippedRight = Math.min(map.width, cameraTileRight);
  const clippedBottom = Math.min(map.height, cameraTileBottom);

  if (clippedRight > clippedLeft && clippedBottom > clippedTop) {
    ctx.strokeStyle = "#ffe88a";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      layout.x + clippedLeft * layout.scale,
      layout.y + clippedTop * layout.scale,
      (clippedRight - clippedLeft) * layout.scale,
      (clippedBottom - clippedTop) * layout.scale,
    );
  }

  ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
  ctx.lineWidth = 1;
  ctx.strokeRect(layout.x - 0.5, layout.y - 0.5, layout.size + 1, layout.size + 1);
  ctx.restore();
}

/** Рисует миникарту в правом нижнем углу переданной области. */
export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  camera: Camera,
  viewport: Viewport,
): void {
  drawMinimapInLayout(ctx, state, camera, viewport, getMinimapLayout(viewport, state.map));
}
