import qrcode from "qrcode-generator";

// Encode locally. Only the short-lived public start link reaches the camera.
export function drawTelegramCode(canvas: HTMLCanvasElement, link: string) {
  const code = qrcode(0, "M");
  code.addData(link);
  code.make();
  const context = canvas.getContext("2d");
  if (!context) return;
  const modules = code.getModuleCount();
  const border = 4;
  const cell = 4;
  canvas.width = canvas.height = (modules + 2 * border) * cell;
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "black";
  for (let y = 0; y < modules; y++)
    for (let x = 0; x < modules; x++)
      if (code.isDark(y, x))
        context.fillRect((x + border) * cell, (y + border) * cell, cell, cell);
  canvas.hidden = false;
}
