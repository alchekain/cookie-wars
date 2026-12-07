/**
 * Canvas 2D рендер, камера, ввод мыши/клавиатуры, HUD.
 * Вся логика игры живёт в src/sim/ — сюда только отображение и ввод.
 */
export function bootstrap(root: HTMLElement): void {
  const canvas = document.createElement("canvas");
  canvas.width = root.clientWidth || 800;
  canvas.height = root.clientHeight || 600;
  root.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D не поддерживается");
  }

  // TODO(M1): карта 64x64, камера, миникарта. Пока заглушка.
  ctx.fillStyle = "#7ab35d";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#fff8e7";
  ctx.font = "28px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Война за печеньки — скоро будет карта!", canvas.width / 2, canvas.height / 2);
}
