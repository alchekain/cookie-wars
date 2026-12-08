import {
  centerCameraAtWorld,
  clampCamera,
  panCameraByScreenDelta,
  panCameraWorld,
  zoomCameraAtPoint,
  type Camera,
} from "./camera";
import { TILE_SIZE } from "./constants";
import {
  drawMinimap,
  getMinimapLayout,
  isInsideMinimap,
  minimapPointToTile,
} from "./minimap";
import { renderGame, type Viewport } from "./renderer";
import { createInitialGameState, orderMove, SECONDS_PER_TICK, step } from "../sim/engine";

const DEMO_UNIT_ID = 1;
const KEYBOARD_PAN_SPEED_SCREEN_PX = 520;
const WHEEL_LINE_HEIGHT_PX = 16;
const CAMERA_KEYS = new Set(["w", "a", "s", "d", "arrowup", "arrowleft", "arrowdown", "arrowright"]);

/**
 * Canvas 2D рендер, камера, ввод мыши/клавиатуры, HUD.
 * Вся логика игры живёт в src/sim/ — сюда только отображение и ввод.
 */
export function bootstrap(root: HTMLElement): void {
  const canvas = document.createElement("canvas");
  canvas.style.display = "block";
  root.appendChild(canvas);

  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas 2D не поддерживается");
  }
  const ctx: CanvasRenderingContext2D = context;

  let viewport: Viewport = { width: 800, height: 600 };
  let pixelRatio = 1;

  function resizeCanvas(): void {
    const width = Math.max(1, root.clientWidth || window.innerWidth || 800);
    const height = Math.max(1, root.clientHeight || window.innerHeight || 600);
    pixelRatio = window.devicePixelRatio || 1;
    viewport = { width, height };
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  resizeCanvas();

  let state = createInitialGameState();
  const worldWidth = state.map.width * TILE_SIZE;
  const worldHeight = state.map.height * TILE_SIZE;
  const [dogsStart] = state.map.startPositions;
  let camera: Camera = centerCameraAtWorld(
    { x: 0, y: 0, zoom: 1 },
    (dogsStart.x + 0.5) * TILE_SIZE,
    (dogsStart.y + 0.5) * TILE_SIZE,
    viewport.width,
    viewport.height,
    worldWidth,
    worldHeight,
  );

  function clampCurrentCamera(): void {
    camera = clampCamera(camera, viewport.width, viewport.height, worldWidth, worldHeight);
  }

  window.addEventListener("resize", () => {
    resizeCanvas();
    clampCurrentCamera();
  });

  const pressedKeys = new Set<string>();
  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (CAMERA_KEYS.has(key)) {
      pressedKeys.add(key);
      event.preventDefault();
    }
  });
  window.addEventListener("keyup", (event) => {
    pressedKeys.delete(event.key.toLowerCase());
  });
  window.addEventListener("blur", () => {
    pressedKeys.clear();
  });

  function canvasPoint(event: MouseEvent | WheelEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function jumpCameraToMinimapPoint(x: number, y: number): void {
    const layout = getMinimapLayout(viewport, state.map);
    const tile = minimapPointToTile(layout, x, y);
    camera = centerCameraAtWorld(
      camera,
      tile.x * TILE_SIZE,
      tile.y * TILE_SIZE,
      viewport.width,
      viewport.height,
      worldWidth,
      worldHeight,
    );
  }

  let cameraDragLast: { x: number; y: number } | null = null;
  let minimapDragging = false;

  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
  });

  canvas.addEventListener("mousedown", (event) => {
    const point = canvasPoint(event);
    const minimapLayout = getMinimapLayout(viewport, state.map);

    if (event.button === 0 && isInsideMinimap(minimapLayout, point.x, point.y)) {
      minimapDragging = true;
      jumpCameraToMinimapPoint(point.x, point.y);
      event.preventDefault();
      return;
    }

    if (event.button === 1 || event.button === 2) {
      cameraDragLast = point;
      event.preventDefault();
      return;
    }

    if (event.button === 0) {
      const worldX = camera.x + point.x / camera.zoom;
      const worldY = camera.y + point.y / camera.zoom;
      state = orderMove(state, DEMO_UNIT_ID, {
        x: Math.floor(worldX / TILE_SIZE),
        y: Math.floor(worldY / TILE_SIZE),
      });
    }
  });

  window.addEventListener("mousemove", (event) => {
    const point = canvasPoint(event);
    if (minimapDragging) {
      jumpCameraToMinimapPoint(point.x, point.y);
      return;
    }
    if (cameraDragLast) {
      camera = panCameraByScreenDelta(
        camera,
        point.x - cameraDragLast.x,
        point.y - cameraDragLast.y,
        viewport.width,
        viewport.height,
        worldWidth,
        worldHeight,
      );
      cameraDragLast = point;
    }
  });

  window.addEventListener("mouseup", (event) => {
    if (event.button === 0) {
      minimapDragging = false;
    }
    if (event.button === 1 || event.button === 2) {
      cameraDragLast = null;
    }
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const point = canvasPoint(event);
      const deltaYPx =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * WHEEL_LINE_HEIGHT_PX
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * viewport.height
            : event.deltaY;
      camera = zoomCameraAtPoint(
        camera,
        point.x,
        point.y,
        Math.exp(-deltaYPx * 0.001),
        viewport.width,
        viewport.height,
        worldWidth,
        worldHeight,
      );
    },
    { passive: false },
  );

  function updateKeyboardCamera(deltaSeconds: number): void {
    const right = pressedKeys.has("d") || pressedKeys.has("arrowright") ? 1 : 0;
    const left = pressedKeys.has("a") || pressedKeys.has("arrowleft") ? 1 : 0;
    const down = pressedKeys.has("s") || pressedKeys.has("arrowdown") ? 1 : 0;
    const up = pressedKeys.has("w") || pressedKeys.has("arrowup") ? 1 : 0;
    const dx = right - left;
    const dy = down - up;
    if (dx === 0 && dy === 0) {
      return;
    }

    const length = Math.hypot(dx, dy);
    const speedWorldPx = KEYBOARD_PAN_SPEED_SCREEN_PX / camera.zoom;
    camera = panCameraWorld(
      camera,
      (dx / length) * speedWorldPx * deltaSeconds,
      (dy / length) * speedWorldPx * deltaSeconds,
      viewport.width,
      viewport.height,
      worldWidth,
      worldHeight,
    );
  }

  let lastFrameTime = performance.now();
  let accumulatorSeconds = 0;

  function frame(now: number): void {
    const deltaSeconds = Math.min(0.25, (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    accumulatorSeconds += deltaSeconds;

    while (accumulatorSeconds >= SECONDS_PER_TICK) {
      state = step(state);
      accumulatorSeconds -= SECONDS_PER_TICK;
    }

    updateKeyboardCamera(deltaSeconds);
    renderGame(ctx, state, camera, viewport);
    drawMinimap(ctx, state, camera, viewport);
    requestAnimationFrame(frame);
  }

  clampCurrentCamera();
  requestAnimationFrame(frame);
}
