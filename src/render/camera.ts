export interface Camera {
  /** Левый край видимой области в мировых пикселях. */
  x: number;
  /** Верхний край видимой области в мировых пикселях. */
  y: number;
  zoom: number;
}

export const MIN_CAMERA_ZOOM = 0.35;
export const MAX_CAMERA_ZOOM = 2.5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Ограничивает камеру миром; если мир уже экрана, центрирует его. */
export function clampCamera(
  camera: Camera,
  viewportWidth: number,
  viewportHeight: number,
  worldWidth: number,
  worldHeight: number,
): Camera {
  const viewWorldWidth = viewportWidth / camera.zoom;
  const viewWorldHeight = viewportHeight / camera.zoom;
  const maxX = worldWidth - viewWorldWidth;
  const maxY = worldHeight - viewWorldHeight;

  return {
    ...camera,
    x: maxX >= 0 ? clamp(camera.x, 0, maxX) : maxX / 2,
    y: maxY >= 0 ? clamp(camera.y, 0, maxY) : maxY / 2,
  };
}

export function panCameraWorld(
  camera: Camera,
  dx: number,
  dy: number,
  viewportWidth: number,
  viewportHeight: number,
  worldWidth: number,
  worldHeight: number,
): Camera {
  return clampCamera(
    { ...camera, x: camera.x + dx, y: camera.y + dy },
    viewportWidth,
    viewportHeight,
    worldWidth,
    worldHeight,
  );
}

/** Панорамирование «хватания карты» при перетаскивании мышью. */
export function panCameraByScreenDelta(
  camera: Camera,
  dxScreen: number,
  dyScreen: number,
  viewportWidth: number,
  viewportHeight: number,
  worldWidth: number,
  worldHeight: number,
): Camera {
  return panCameraWorld(
    camera,
    -dxScreen / camera.zoom,
    -dyScreen / camera.zoom,
    viewportWidth,
    viewportHeight,
    worldWidth,
    worldHeight,
  );
}

export function zoomCameraAtPoint(
  camera: Camera,
  screenX: number,
  screenY: number,
  zoomFactor: number,
  viewportWidth: number,
  viewportHeight: number,
  worldWidth: number,
  worldHeight: number,
): Camera {
  const zoom = clamp(camera.zoom * zoomFactor, MIN_CAMERA_ZOOM, MAX_CAMERA_ZOOM);
  const anchorWorldX = camera.x + screenX / camera.zoom;
  const anchorWorldY = camera.y + screenY / camera.zoom;
  return clampCamera(
    {
      x: anchorWorldX - screenX / zoom,
      y: anchorWorldY - screenY / zoom,
      zoom,
    },
    viewportWidth,
    viewportHeight,
    worldWidth,
    worldHeight,
  );
}

export function centerCameraAtWorld(
  camera: Camera,
  worldX: number,
  worldY: number,
  viewportWidth: number,
  viewportHeight: number,
  worldWidth: number,
  worldHeight: number,
): Camera {
  return clampCamera(
    {
      ...camera,
      x: worldX - viewportWidth / camera.zoom / 2,
      y: worldY - viewportHeight / camera.zoom / 2,
    },
    viewportWidth,
    viewportHeight,
    worldWidth,
    worldHeight,
  );
}
