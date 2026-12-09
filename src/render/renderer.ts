import type { Camera } from "./camera";
import { TILE_SIZE } from "./constants";
import type { SpriteLibrary } from "./sprites";
import { getBuildingDefinition } from "../sim/engine";
import type { Building, GameState, TileType, Unit, Vec2 } from "../sim/types";

export interface Viewport {
  width: number;
  height: number;
}

export interface DragRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PlacementGhost {
  pos: Vec2;
  size: Vec2;
  valid: boolean;
}

export interface RenderOverlay {
  selectedUnitIds?: ReadonlySet<number>;
  selectedBuildingId?: number | null;
  dragRect?: DragRect | null;
  placementGhost?: PlacementGhost | null;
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

function buildingScreenRect(building: Building, camera: Camera): { x: number; y: number; width: number; height: number } {
  const definition = getBuildingDefinition(building.defId);
  const width = (definition?.size.x ?? 1) * TILE_SIZE * camera.zoom;
  const height = (definition?.size.y ?? 1) * TILE_SIZE * camera.zoom;
  return {
    x: (building.pos.x * TILE_SIZE - camera.x) * camera.zoom,
    y: (building.pos.y * TILE_SIZE - camera.y) * camera.zoom,
    width,
    height,
  };
}

function isBuildingRevealed(state: GameState, building: Building): boolean {
  const definition = getBuildingDefinition(building.defId);
  if (!definition) {
    return false;
  }
  for (let y = building.pos.y; y < building.pos.y + definition.size.y; y += 1) {
    for (let x = building.pos.x; x < building.pos.x + definition.size.x; x += 1) {
      if (x >= 0 && y >= 0 && x < state.map.width && y < state.map.height) {
        if (state.fog.dogs[y * state.map.width + x] !== "hidden") {
          return true;
        }
      }
    }
  }
  return false;
}

function buildingColor(building: Building): string {
  const definition = getBuildingDefinition(building.defId);
  if (building.faction === "cats") {
    return "#9f76c9";
  }
  switch (definition?.kind) {
    case "townhall":
      return "#c77832";
    case "house":
      return "#dfad55";
    case "school":
      return "#d7834a";
    case "workshop":
      return "#aa7f67";
    case "tower":
      return "#ba9251";
    default:
      return "#b88448";
  }
}

function drawBuildings(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  camera: Camera,
  overlay: RenderOverlay,
  sprites?: SpriteLibrary,
): void {
  for (const building of state.buildings) {
    if (!isBuildingRevealed(state, building)) {
      continue;
    }
    const rect = buildingScreenRect(building, camera);
    if (rect.x + rect.width < 0 || rect.y + rect.height < 0) {
      continue;
    }

    ctx.save();
    if (building.underConstruction) {
      ctx.globalAlpha = 0.66;
    }
    if (building.collapsed) {
      ctx.globalAlpha = 0.82;
    }
    const sprite = sprites?.get("buildings", building.defId) ?? null;
    if (sprite && !building.collapsed) {
      ctx.drawImage(sprite, rect.x, rect.y, rect.width, rect.height);
    } else {
      ctx.fillStyle = building.collapsed ? "#8d7d6f" : buildingColor(building);
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(1, 2 * camera.zoom);
    ctx.strokeStyle = building.id === overlay.selectedBuildingId ? "#ffe875" : "rgba(44, 26, 14, 0.86)";
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);

    if (building.underConstruction) {
      ctx.strokeStyle = "rgba(255, 244, 190, 0.58)";
      ctx.lineWidth = Math.max(1, camera.zoom);
      ctx.beginPath();
      ctx.moveTo(rect.x, rect.y);
      ctx.lineTo(rect.x + rect.width, rect.y + rect.height);
      ctx.moveTo(rect.x + rect.width, rect.y);
      ctx.lineTo(rect.x, rect.y + rect.height);
      ctx.stroke();
    }

    if (building.collapsed) {
      ctx.font = `${Math.max(12, rect.height * 0.36)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("📦", rect.x + rect.width / 2, rect.y + rect.height / 2);
    }

    const barWidth = rect.width - 4;
    if (!building.collapsed && barWidth > 8) {
      ctx.fillStyle = "rgba(30, 18, 12, 0.75)";
      ctx.fillRect(rect.x + 2, rect.y + 2, barWidth, 4);
      ctx.fillStyle = building.underConstruction ? "#ffd35d" : "#70d66b";
      ctx.fillRect(rect.x + 2, rect.y + 2, barWidth * building.buildProgress, 4);
    }
    ctx.restore();
  }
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

function drawTraps(ctx: CanvasRenderingContext2D, state: GameState, camera: Camera): void {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const trap of state.traps) {
    const x = Math.round(trap.pos.x);
    const y = Math.round(trap.pos.y);
    if (x < 0 || y < 0 || x >= state.map.width || y >= state.map.height) {
      continue;
    }
    if (state.fog.dogs[y * state.map.width + x] !== "visible") {
      continue;
    }
    const center = {
      x: ((trap.pos.x + 0.5) * TILE_SIZE - camera.x) * camera.zoom,
      y: ((trap.pos.y + 0.5) * TILE_SIZE - camera.y) * camera.zoom,
    };
    ctx.font = `${Math.max(10, TILE_SIZE * camera.zoom * 0.48)}px system-ui, sans-serif`;
    ctx.fillText(trap.faction === "dogs" ? "🦴" : "🧶", center.x, center.y);
  }
  ctx.restore();
}

function drawProjectiles(ctx: CanvasRenderingContext2D, state: GameState, camera: Camera): void {
  ctx.save();
  for (const projectile of state.projectiles) {
    const duration = Math.max(1, projectile.impactTick - projectile.createdTick);
    const progress = Math.max(0, Math.min(1, (state.tick - projectile.createdTick) / duration));
    const worldX = projectile.source.x + (projectile.target.x - projectile.source.x) * progress;
    const worldY = projectile.source.y + (projectile.target.y - projectile.source.y) * progress;
    const tileX = Math.round(worldX);
    const tileY = Math.round(worldY);
    if (tileX < 0 || tileY < 0 || tileX >= state.map.width || tileY >= state.map.height) {
      continue;
    }
    if (state.fog.dogs[tileY * state.map.width + tileX] !== "visible") {
      continue;
    }
    const center = {
      x: ((worldX + 0.5) * TILE_SIZE - camera.x) * camera.zoom,
      y: ((worldY + 0.5) * TILE_SIZE - camera.y) * camera.zoom,
    };
    const radius = Math.max(2, TILE_SIZE * camera.zoom * 0.13);
    ctx.fillStyle = projectile.faction === "dogs" ? "#ffd36d" : "#f2e8ff";
    ctx.strokeStyle = "rgba(60, 35, 18, 0.75)";
    ctx.lineWidth = Math.max(1, camera.zoom);
    ctx.beginPath();
    ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawUnits(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  camera: Camera,
  overlay: RenderOverlay,
  sprites?: SpriteLibrary,
): void {
  for (const unit of state.units) {
    const tileX = Math.round(unit.pos.x);
    const tileY = Math.round(unit.pos.y);
    if (tileX < 0 || tileY < 0 || tileX >= state.map.width || tileY >= state.map.height) {
      continue;
    }
    const fogIndex = tileY * state.map.width + tileX;
    if (unit.faction !== PLAYER_FACTION && state.fog.dogs[fogIndex] !== "visible") {
      continue;
    }

    const center = unitScreenCenter(unit, camera);
    const radius = Math.max(3, TILE_SIZE * camera.zoom * 0.3);
    const selected = overlay.selectedUnitIds?.has(unit.id) === true;
    ctx.save();
    if (unit.status === "tired" || unit.status === "resting") {
      ctx.globalAlpha = 0.68;
    }
    ctx.lineWidth = Math.max(1, 2 * camera.zoom);

    if (selected) {
      ctx.strokeStyle = "#fff06a";
      ctx.lineWidth = Math.max(2, 3 * camera.zoom);
      ctx.beginPath();
      ctx.arc(center.x, center.y, radius + 3 * camera.zoom, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.strokeStyle = "rgba(40, 25, 15, 0.75)";
    const sprite = sprites?.get("units", unit.defId) ?? null;
    if (sprite) {
      const waypoint = unit.path?.[unit.pathIndex ?? 1];
      const movingLeft = waypoint ? waypoint.x - unit.pos.x < -1e-6 : false;
      const bob = unit.status === "moving" || unit.status === "tired"
        ? Math.sin((state.tick + unit.id) * 0.55) * radius * 0.08
        : 0;
      const wiggle = unit.status === "working" ? Math.sin((state.tick + unit.id) * 0.7) * 0.09 : 0;
      const spriteSize = radius * 2.55;
      ctx.save();
      ctx.translate(center.x, center.y + bob);
      ctx.rotate(wiggle);
      ctx.scale(movingLeft ? -1 : 1, 1);
      ctx.drawImage(sprite, -spriteSize / 2, -spriteSize / 2, spriteSize, spriteSize);
      ctx.restore();
    } else if (unit.faction === "dogs") {
      ctx.fillStyle = unit.status === "working" ? "#f7c04f" : "#f2a83b";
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

    if (unit.cargo) {
      ctx.fillStyle = unit.cargo.type === "cookies" ? "#7a431d" : "#d7dde8";
      ctx.beginPath();
      ctx.arc(center.x + radius * 0.65, center.y - radius * 0.65, Math.max(2, radius * 0.28), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
    if (unit.status === "tired" || unit.status === "resting") {
      ctx.font = `${Math.max(10, radius * 1.1)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("💤", center.x + radius * 0.55, center.y - radius * 0.82);
    }
    if (unit.slowUntilTick > state.tick) {
      ctx.strokeStyle = "rgba(120, 210, 255, 0.9)";
      ctx.lineWidth = Math.max(1, 1.5 * camera.zoom);
      ctx.beginPath();
      ctx.arc(center.x, center.y, radius + 1.5 * camera.zoom, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawPlacementGhost(ctx: CanvasRenderingContext2D, camera: Camera, ghost: PlacementGhost): void {
  const x = (ghost.pos.x * TILE_SIZE - camera.x) * camera.zoom;
  const y = (ghost.pos.y * TILE_SIZE - camera.y) * camera.zoom;
  const width = ghost.size.x * TILE_SIZE * camera.zoom;
  const height = ghost.size.y * TILE_SIZE * camera.zoom;
  ctx.save();
  ctx.fillStyle = ghost.valid ? "rgba(70, 220, 90, 0.34)" : "rgba(230, 55, 55, 0.36)";
  ctx.strokeStyle = ghost.valid ? "#55ee77" : "#ff6666";
  ctx.lineWidth = Math.max(2, 2 * camera.zoom);
  ctx.fillRect(x, y, width, height);
  ctx.strokeRect(x, y, width, height);
  ctx.restore();
}

function drawDragRect(ctx: CanvasRenderingContext2D, dragRect: DragRect): void {
  const x = Math.min(dragRect.x0, dragRect.x1);
  const y = Math.min(dragRect.y0, dragRect.y1);
  const width = Math.abs(dragRect.x1 - dragRect.x0);
  const height = Math.abs(dragRect.y1 - dragRect.y0);
  ctx.save();
  ctx.fillStyle = "rgba(90, 170, 255, 0.14)";
  ctx.strokeStyle = "rgba(170, 220, 255, 0.92)";
  ctx.lineWidth = 1;
  ctx.fillRect(x, y, width, height);
  ctx.strokeRect(x + 0.5, y + 0.5, width, height);
  ctx.restore();
}

/** Рисует карту, здания, приказы, туман войны, юнитов и временные элементы ввода. */
export function renderGame(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  camera: Camera,
  viewport: Viewport,
  overlay: RenderOverlay = {},
  sprites?: SpriteLibrary,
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
      const sprite = sprites?.get("tiles", tile) ?? null;
      if (sprite) {
        ctx.drawImage(sprite, rect.x, rect.y, rect.size + 0.5, rect.size + 0.5);
      } else {
        ctx.fillStyle = tileColor(tile, x, y);
        ctx.fillRect(rect.x, rect.y, rect.size + 0.5, rect.size + 0.5);
      }
    }
  }

  drawBuildings(ctx, state, camera, overlay, sprites);
  drawTraps(ctx, state, camera);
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

  drawUnits(ctx, state, camera, overlay, sprites);
  drawProjectiles(ctx, state, camera);
  if (overlay.placementGhost) {
    drawPlacementGhost(ctx, camera, overlay.placementGhost);
  }
  if (overlay.dragRect) {
    drawDragRect(ctx, overlay.dragRect);
  }
}
