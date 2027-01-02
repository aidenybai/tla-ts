import { expect, it } from "vite-plus/test";
import { checkScript } from "./web-gl-check";

// https://registry.khronos.org/webgl/specs/latest/1.0/#2.1
it("gives a canvas one WebGL context", async () => {
  expect(
    await checkScript(`
const gl = canvas.getContext("webgl", { alpha: false, stencil: true });
expectSame("the second context", canvas.getContext("experimental-webgl") === gl, true);
expectSame("the 2d context", canvas.getContext("2d"), null);
expectSame("the other version", canvas.getContext("webgl2"), null);
const attributes = gl.getContextAttributes();
expectSame("the attributes", [attributes.alpha, attributes.depth, attributes.stencil, attributes.premultipliedAlpha, attributes.preserveDrawingBuffer], "false,true,true,true,false");
expectSame("the size", [gl.drawingBufferWidth, gl.drawingBufferHeight], "4,2");
expectSame("the viewport", gl.getParameter(gl.VIEWPORT), "0,0,4,2");
canvas.width = 3;
expectSame("the new size", [gl.drawingBufferWidth, gl.drawingBufferHeight], "3,2");
expectSame("the old viewport", gl.getParameter(gl.VIEWPORT), "0,0,4,2");
const changed = document.createElement("canvas");
const options = { get alpha() { changed.getContext("2d"); return true; } };
expectSame("the context after its options took another", changed.getContext("webgl", options), null);
expectSame("the strictest attribute", document.createElement("canvas").getContext("webgl", { failIfMajorPerformanceCaveat: true }), null);
`),
  ).toEqual([undefined, undefined]);
});

// https://registry.khronos.org/webgl/specs/latest/1.0/#5.14.3
it("keeps each WebGL error until the page asks for it", async () => {
  expect(
    await checkScript(`
const gl = canvas.getContext("webgl");
gl.enable(gl.TEXTURE_2D);
gl.lineWidth(0);
gl.enable(gl.TEXTURE_2D);
gl.blendFunc(gl.CONSTANT_COLOR, gl.CONSTANT_ALPHA);
expectSame("the errors", [gl.getError(), gl.getError(), gl.getError()].sort(), [gl.INVALID_ENUM, gl.INVALID_VALUE, gl.INVALID_OPERATION]);
expectSame("the error after them", gl.getError(), gl.NO_ERROR);
expectSame("the unchanged state", [gl.getParameter(gl.LINE_WIDTH), gl.getParameter(gl.BLEND_SRC_RGB)], [1, gl.ONE]);
const other = document.createElement("canvas").getContext("webgl");
gl.bindBuffer(gl.ARRAY_BUFFER, other.createBuffer());
expectSame("the error for a foreign buffer", gl.getError(), gl.INVALID_OPERATION);
`),
  ).toEqual([undefined, undefined]);
});

// https://registry.khronos.org/webgl/specs/latest/1.0/#5.15.2
it("loses a WebGL context and restores it in tasks", async () => {
  expect(
    await checkScript(`
const gl = canvas.getContext("webgl");
const extension = gl.getExtension("WEBGL_lose_context");
const buffer = gl.createBuffer();
gl.clearColor(1, 0, 0, 1);
let isLost = false;
canvas.addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  isLost = true;
  extension.restoreContext();
  expectSame("the error for a loss that isn't restorable yet", gl.getError(), gl.INVALID_OPERATION);
  setTimeout(() => {
    extension.restoreContext();
    extension.restoreContext();
    expectSame("the error for asking twice", [gl.getError(), gl.isContextLost()], [gl.NO_ERROR, true]);
  });
});
canvas.addEventListener("webglcontextrestored", () => {
  expectSame("the first event", isLost, true);
  expectSame("the restored context", [gl.isContextLost(), gl.getParameter(gl.COLOR_CLEAR_VALUE)], "false,0,0,0,0");
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  expectSame("the error for an older buffer", gl.getError(), gl.INVALID_OPERATION);
});
extension.loseContext();
expectSame("the event before its task", isLost, false);
expectSame("the lost context", [gl.isContextLost(), gl.getError(), gl.getError(), gl.createBuffer() === null], [true, gl.CONTEXT_LOST_WEBGL, gl.NO_ERROR, false]);
`),
  ).toEqual([undefined, undefined]);
});
