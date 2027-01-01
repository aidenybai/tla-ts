import { expect, it } from "vite-plus/test";
import { checkScript } from "./web-gl-check";

// https://registry.khronos.org/webgl/specs/latest/1.0/#2.2
it("shows the drawing buffer and empties it for the next frame", async () => {
  expect(
    await checkScript(`
const gl = canvas.getContext("webgl");
gl.clearColor(1, 0, 0, 1);
gl.clear(gl.COLOR_BUFFER_BIT);
gl.enable(gl.SCISSOR_TEST);
gl.scissor(1, 1, 2, 5);
gl.clearColor(0, 0, 1, 0.5);
gl.colorMask(true, false, true, true);
gl.clear(gl.COLOR_BUFFER_BIT);
expectSame("the pixel in the box", readPixel(gl, 1, 1), "0,0,255,128");
expectSame("the pixel below it", readPixel(gl, 1, 0), "255,0,0,255");
expectSame("the pixel outside", readPixel(gl, 9, 0), "0,0,0,0");
const copy = document.createElement("canvas").getContext("2d");
copy.drawImage(canvas, 0, 0);
expectSame("the upper row of the picture", copy.getImageData(0, 0, 2, 1).data, "255,0,0,255,0,0,255,128");
expectSame("the lower row of the picture", copy.getImageData(1, 1, 1, 1).data, "255,0,0,255");
const unseen = new OffscreenCanvas(1, 1).getContext("webgl");
unseen.clearColor(1, 0, 0, 1);
unseen.clear(unseen.COLOR_BUFFER_BIT);
requestAnimationFrame(() => setTimeout(() => {
  gl.flush();
  expectSame("the emptied pixel", readPixel(gl, 0, 0), "0,0,0,0");
  expectSame("the pixel that no page shows", readPixel(unseen, 0, 0), "255,0,0,255");
}, 100));
`),
  ).toEqual([undefined, undefined]);
});

// https://registry.khronos.org/webgl/specs/latest/1.0/#5.14.8
it("uploads the images of the page to textures", async () => {
  expect(
    await checkScript(`
const gl = canvas.getContext("webgl");
const image = new ImageData(new Uint8ClampedArray([200, 100, 50, 255, 200, 100, 50, 128, 1, 2, 3, 255, 4, 5, 6, 0]), 2, 2);
gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
const upload = (format, type, source) => {
  const texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.texImage2D(gl.TEXTURE_2D, 0, format, format, type, source);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  expectSame("the status", gl.checkFramebufferStatus(gl.FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE);
};
upload(gl.RGBA, gl.UNSIGNED_BYTE, image);
expectSame("the first row", [...readPixel(gl, 0, 0), ...readPixel(gl, 1, 0)], "200,100,50,255,200,100,50,128");
gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
upload(gl.RGBA, gl.UNSIGNED_BYTE, image);
expectSame("the flipped row", [...readPixel(gl, 0, 0), ...readPixel(gl, 1, 0), ...readPixel(gl, 1, 1)], "1,2,3,255,0,0,0,0,100,50,25,128");
const source = document.createElement("canvas");
source.width = source.height = 1;
const pen = source.getContext("2d");
pen.fillStyle = "rgb(255 0 255)";
pen.fillRect(0, 0, 1, 1);
upload(gl.RGB, gl.UNSIGNED_SHORT_5_6_5, source);
expectSame("the canvas", readPixel(gl, 0, 0), "255,0,255,255");
gl.texSubImage2D(gl.TEXTURE_2D, 0, 1, 0, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, source);
expectSame("the error for a place outside", gl.getError(), gl.INVALID_VALUE);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(3));
expectSame("the error for a short array", gl.getError(), gl.INVALID_OPERATION);
const frame = new VideoFrame(source, { timestamp: 0 });
frame.close();
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
expectSame("the error for a closed frame", gl.getError(), gl.INVALID_OPERATION);
`),
  ).toEqual([undefined, undefined]);
});

// https://registry.khronos.org/webgl/specs/latest/1.0/#6.6
it("tells which framebuffers of WebGL are complete", async () => {
  expect(
    await checkScript(`
const gl = canvas.getContext("webgl");
gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
const getStatus = () => gl.checkFramebufferStatus(gl.FRAMEBUFFER);
expectSame("the status without images", getStatus(), gl.FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT);
const attach = (point, format, width) => {
  const buffer = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
  gl.renderbufferStorage(gl.RENDERBUFFER, format, width, 4);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, point, gl.RENDERBUFFER, buffer);
  return buffer;
};
attach(gl.COLOR_ATTACHMENT0, gl.DEPTH_COMPONENT16, 4);
expectSame("the status with depth as color", getStatus(), gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT);
attach(gl.COLOR_ATTACHMENT0, gl.RGBA4, 4);
expectSame("the status with color", getStatus(), gl.FRAMEBUFFER_COMPLETE);
const depth = attach(gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT16, 8);
expectSame("the status with two sizes", getStatus(), gl.FRAMEBUFFER_INCOMPLETE_DIMENSIONS);
gl.clear(gl.COLOR_BUFFER_BIT);
expectSame("the error of a clear", gl.getError(), gl.INVALID_FRAMEBUFFER_OPERATION);
gl.deleteRenderbuffer(depth);
expectSame("the status after the deletion", getStatus(), gl.FRAMEBUFFER_COMPLETE);
gl.clearColor(0.5, 0.25, 1, 1);
gl.clear(gl.COLOR_BUFFER_BIT);
expectSame("a pixel of four bits", readPixel(gl, 0, 0), "136,68,255,255");
`),
  ).toEqual([undefined, undefined]);
});
