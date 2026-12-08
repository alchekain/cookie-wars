import type { Camera } from "./camera";
import { TILE_SIZE } from "./constants";
import type { GameState, TileType, Unit } from "../sim/types";

export interface Viewport {
  width: number;
  height: number;
}

const PLAYER_FACTION = "dogs" as const;

/** Приятные цвета-заглушки для тайлов M1. */
export function tileColor(tile: TileType, x: number, y: number): string {
  switch (tile) {
    case "grass":
      return (x + y) % 2 === 0 ? "#78bd5f" : "#70b458";
    case "road":
      return "#b9935f";
    case "water":
      return (x + y) % 2 === 0 ? "#3d91c9" : "#3687bf";
    case "cookies":
      return "#c98235";
    case "materials":
      return "#8d939e";
  }
}

function screenRectForTile(camera: Camera, x: number, y: number): { x: number; y: number; size: number } {
  return {
    x: (x * TILE_SIZE - camera.x) * camera.zoom,
    y: (y * TILE_SIZE - camera.y) * camera.zoom,
    size: TILE_SIZE * camera.zoom,
  };
}

function unitScreenCenter(unit: Unit, camera: Camera): { x: number; y: number } {
  return {
    x: ((unit.pos.x + 0.5) * TILE_SIZE - camera.x) * camera.zoom,
    y: ((unit.pos.y + 0.5) * TILE_SIZE - camera.y) * camera.zoom,
  };
}

function drawPaths(ctx: CanvasRenderingContext2D, state: GameState, camera: Camera): void {
  ctx.save();
  ctx.lineWidth = Math.max(1, 2 * camera.zoom);
  ctx.strokeStyle = "rgba(255, 248, 210, 0.8)";
  ctx.setLineDash([5 * camera.zoom, 4 * camera.zoom]);

  for (const unit of state.units) {
    if (unit.faction !== PLAYER_FACTION || !unit.path || unit.path.length < 2) {
      continue;
    }
    const start = unitScreenCenter(unit, camera);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    for (let index = unit.pathIndex ?? 1; index < unit.path.length; index += 1) {
      const waypoint = unit.path[index];
      ctx.lineTo(
        ((waypoint.x + 0.5) * TILE_SIZE - camera.x) * camera.zoom,
        ((waypoint.y + 0.5) * TILE_SIZE - camera.y) * camera.zoom,
      );
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawUnits(ctx: CanvasRenderingContext2D, state: GameState, camera: Camera): void {
  for (const unit of state.units) {
    const tileX = Math.round(unit.pos.x);
    const tileY = Math.round(unit.pos.y);
    const fogIndex = tileY * state.map.width + tileX;
    if (unit.faction !== PLAYER_FACTION && state.fog.dogs[fogIndex] !== "visible") {
      continue;
    }

    const center = unitScreenCenter(unit, camera);
    const radius = Math.max(3, TILE_SIZE * camera.zoom * 0.3);
    ctx.save();
    ctx.lineWidth = Math.max(1, 2 * camera.zoom);
    ctx.strokeStyle = "rgba(40, 25, 15, 0.75)";

    if (unit.faction === "dogs") {
      ctx.fillStyle = "#f2a83b";
      ctx.beginPath();
      ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#fff2c7";
      ctx.beginPath();
      ctx.arc(center.x - radius * 0.25, center.y - radius * 0.25, radius * 0.22, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = "#a77bd8";
      ctx.beginPath();
      ctx.moveTo(center.x, center.y - radius);
      ctx.lineTo(center.x + radius, center.y);
      ctx.lineTo(center.x, center.y + radius);
      ctx.lineTo(center.x - radius, center.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#f3dcff";
      ctx.beginPath();
      ctx.arc(center.x, center.y, radius * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

/** Рисует карту, путь юнитов, туман войны и сами юниты в текущем viewport. */
export function renderGame(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  camera: Camera,
  viewport: Viewport,
): void {
  ctx.fillStyle = "#182016";
  ctx.fillRect(0, 0, viewport.width, viewport.height);

  const map = state.map;
  const worldLeft = camera.x;
  const worldRight = camera.x + viewport.width / camera.zoom;
  const worldTop = camera.y;
  const worldBottom = camera.y + viewport.height / camera.zoom;
  const startX = Math.max(0, Math.floor(worldLeft / TILE_SIZE));
  const endX = Math.min(map.width - 1, Math.ceil(worldRight / TILE_SIZE));
  const startY = Math.max(0, Math.floor(worldTop / TILE_SIZE));
  const endY = Math.min(map.height - 1, Math.ceil(worldBottom / TILE_SIZE));

  for (let y = startY; y <= endY; y += 1) {
    for (let x = startX; x <= endX; x += 1) {
      const tile = map.tiles[y * map.width + x];
      const rect = screenRectForTile(camera, x, y);
      ctx.fillStyle = tileColor(tile, x, y);
      ctx.fillRect(rect.x, rect.y, rect.size + 0.5, rect.size + 0.5);
    }
  }

  drawPaths(ctx, state, camera);

  for (let y = startY; y <= endY; y += 1) {
    for (let x = startX; x <= endX; x += 1) {
      const fog = state.fog.dogs[y * map.width + x];
      if (fog === "visible") {
        continue;
      }
      const rect = screenRectForTile(camera, x, y);
      ctx.fillStyle = fog === "hidden" ? "#000000" : "rgba(0, 0, 0, 0.46)";
      ctx.fillRect(rect.x, rect.y, rect.size + 0.5, rect.size + 0.5);
    }
  }

  drawUnits(ctx, state, camera);
}
