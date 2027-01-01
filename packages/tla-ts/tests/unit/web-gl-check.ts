import { checkPage } from "./web-page-check";

const CHECKS = `<canvas id="canvas" width="4" height="2"></canvas>
<script>
const expectSame = (label, found, expected) => {
  const text = found === null || found.length === undefined ? String(found) : Array.from(found).join();
  if (text !== String(expected)) throw new Error(label + " is " + text + " instead of " + expected);
};
const readPixel = (gl, x, y) => {
  const pixel = new Uint8Array(4);
  gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  return pixel;
};
</script>`;

export const checkScript = (script: string) => checkPage(`${CHECKS}\n<script>${script}</script>`);
