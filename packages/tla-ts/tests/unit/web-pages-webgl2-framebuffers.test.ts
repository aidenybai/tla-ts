import { expect, it } from "vite-plus/test";
import { checkShaders2 } from "./web-gl-check";

it("keeps what a framebuffer has apart from what a draw needs", async () => {
  expect(
    await checkShaders2(`
const getError = (act) => {
  act();
  return gl.getError();
};
gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
const getFact = (point, name) => gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, point, name);
expectSame("the error for the size of nothing", getError(() => getFact(gl.DEPTH_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE)), gl.INVALID_OPERATION);
const color = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, color);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
expectSame("the error for levels of an empty image", getError(() => gl.generateMipmap(gl.TEXTURE_2D)), gl.INVALID_OPERATION);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
gl.clearColor(0.5, 0, 1, 0.5);
gl.clear(gl.COLOR_BUFFER_BIT);
expectSame("the color with the curve of sRGB", readPixel(gl, 0, 0), [188, 0, 255, 128]);
gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
expectSame("the error for a copy from the canvas", getError(() => gl.blitFramebuffer(0, 0, 2, 2, 0, 0, 2, 2, gl.COLOR_BUFFER_BIT, gl.NEAREST)), gl.NO_ERROR);
const layers = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D_ARRAY, layers);
gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH24_STENCIL8, 2, 2, 2);
gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, layers, 0, 0);
gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.STENCIL_ATTACHMENT, layers, 0, 1);
expectSame("the error for two layers", getError(() => getFact(gl.DEPTH_STENCIL_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_TEXTURE_LAYER)), gl.INVALID_OPERATION);
expectSame("the error for a wrong name without an image", getError(() => getFact(gl.COLOR_ATTACHMENT1, 0)), gl.INVALID_OPERATION);
gl.bindFramebuffer(gl.FRAMEBUFFER, null);
use(POINT, "#version 300 es\\nvoid main() {}");
expectSame("the error without an output", getError(() => gl.drawArrays(gl.POINTS, 0, 1)), gl.INVALID_OPERATION);
gl.colorMask(false, false, false, false);
expectSame("the error where no color is written", getError(() => gl.drawArrays(gl.POINTS, 0, 1)), gl.NO_ERROR);
`),
  ).toEqual([undefined, undefined]);
});

// https://registry.khronos.org/webgl/specs/latest/2.0/#5.1
it("captures only into buffers of their own that have room", async () => {
  expect(
    await checkShaders2(`
use("#version 300 es\\nout float one; void main() { one = 1.0; gl_Position = vec4(0.0); gl_PointSize = 1.0; }", inNew("color = vec4(1.0);"), (program) => gl.transformFeedbackVaryings(program, ["one"], gl.SEPARATE_ATTRIBS));
const buffer = gl.createBuffer();
gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, 16, gl.STREAM_READ);
gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 2, buffer);
gl.beginTransformFeedback(gl.POINTS);
expectSame("the error for a buffer at two points", gl.getError(), gl.INVALID_OPERATION);
gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 2, null);
gl.beginTransformFeedback(gl.POINTS);
gl.drawArraysInstanced(gl.POINTS, 0, 2, 2);
expectSame("the error of a draw with room", gl.getError(), gl.NO_ERROR);
gl.drawArraysInstanced(gl.POINTS, 0, 2, 2 ** 31 - 1);
expectSame("the error of a draw without room", gl.getError(), gl.INVALID_OPERATION);
gl.endTransformFeedback();
`),
  ).toEqual([undefined, undefined]);
});
