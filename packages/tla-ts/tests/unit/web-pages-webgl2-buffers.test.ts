import { expect, it } from "vite-plus/test";
import { checkShaders2 } from "./web-gl-check";

it("captures vertices, and counts them in a later task", async () => {
  expect(
    await checkShaders2(`
use("#version 300 es\\nout float square; void main() { square = float(gl_VertexID * gl_VertexID); gl_Position = vec4(0.0); }", inNew("color = vec4(1.0);"), (program) => gl.transformFeedbackVaryings(program, ["square"], gl.SEPARATE_ATTRIBS));
const buffer = gl.createBuffer();
gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, 16, gl.STREAM_READ);
const query = gl.createQuery();
gl.beginQuery(gl.TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN, query);
gl.enable(gl.RASTERIZER_DISCARD);
gl.beginTransformFeedback(gl.POINTS);
gl.drawArrays(gl.TRIANGLES, 0, 3);
expectSame("the error for another mode", gl.getError(), gl.INVALID_OPERATION);
gl.drawArrays(gl.POINTS, 1, 3);
gl.endTransformFeedback();
gl.endQuery(gl.TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN);
const found = new Float32Array(4);
gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, found);
expectSame("the squares", found, "1,4,9,0");
expectSame("the result in the same task", gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE), false);
const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
expectSame("the fence in the same task", gl.getSyncParameter(sync, gl.SYNC_STATUS), gl.UNSIGNALED);
setTimeout(() => {
  if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) expectSame("the result", gl.getQueryParameter(query, gl.QUERY_RESULT), 3);
});
`),
  ).toEqual([undefined, undefined]);
});

it("draws to several images and copies between framebuffers", async () => {
  expect(
    await checkShaders2(`
gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
[gl.RGBA8, gl.R32I].forEach((format, index) => {
  gl.bindRenderbuffer(gl.RENDERBUFFER, gl.createRenderbuffer());
  gl.renderbufferStorage(gl.RENDERBUFFER, format, 4, 2);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + index, gl.RENDERBUFFER, gl.getParameter(gl.RENDERBUFFER_BINDING));
});
gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
gl.clearBufferfv(gl.COLOR, 0, [0, 1, 0, 1]);
gl.clearBufferiv(gl.COLOR, 1, [-7, 0, 0, 0]);
use(POINT, "#version 300 es\\nprecision highp float; layout(location = 0) out vec4 color; layout(location = 1) out highp ivec4 number; void main() { if (gl_FragCoord.x < 2.0) discard; color = vec4(1.0, 0.0, 0.0, 1.0); number = ivec4(int(gl_FragCoord.x) - 100000); }");
gl.drawArrays(gl.POINTS, 0, 1);
const numbers = new Int32Array(4 * 4);
gl.readBuffer(gl.COLOR_ATTACHMENT1);
gl.readPixels(0, 0, 4, 1, gl.RGBA_INTEGER, gl.INT, numbers);
expectSame("the integers", [0, 4, 8, 12].map((at) => numbers[at]), "-7,-7,-99998,-99997");
gl.readBuffer(gl.COLOR_ATTACHMENT0);
gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
gl.blitFramebuffer(0, 0, 4, 2, 4, 0, 0, 2, gl.COLOR_BUFFER_BIT, gl.NEAREST);
expectSame("the error of the copy", gl.getError(), gl.NO_ERROR);
gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
expectSame("the mirrored row", [...readPixel(gl, 0, 0), ...readPixel(gl, 3, 0)], "255,0,0,255,0,255,0,255");
`),
  ).toEqual([undefined, undefined]);
});

// https://registry.khronos.org/webgl/specs/latest/2.0/#5.1
it("refuses buffers that are bound for two purposes", async () => {
  expect(
    await checkShaders2(`
use("#version 300 es\\nout float one; void main() { one = 1.0; gl_Position = vec4(0.0); gl_PointSize = 1.0; }", inNew("color = vec4(1.0);"), (program) => gl.transformFeedbackVaryings(program, ["one"], gl.SEPARATE_ATTRIBS));
const buffer = gl.createBuffer();
gl.bindBuffer(gl.COPY_WRITE_BUFFER, buffer);
gl.bufferData(gl.COPY_WRITE_BUFFER, 16, gl.STATIC_DRAW);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
expectSame("the error for indices after a copy", gl.getError(), gl.INVALID_OPERATION);
const feedback = gl.createTransformFeedback();
gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
gl.bufferSubData(gl.COPY_WRITE_BUFFER, 0, new Float32Array(1));
expectSame("the error while transform feedback has the buffer too", gl.getError(), gl.INVALID_OPERATION);
gl.beginTransformFeedback(gl.POINTS);
gl.drawArrays(gl.POINTS, 0, 1);
expectSame("the error of the draw", gl.getError(), gl.INVALID_OPERATION);
gl.pauseTransformFeedback();
gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
gl.bufferData(gl.COPY_WRITE_BUFFER, 8, gl.STATIC_DRAW);
expectSame("the error while it is paused", gl.getError(), gl.INVALID_OPERATION);
gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
gl.endTransformFeedback();
gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
gl.bufferData(gl.COPY_WRITE_BUFFER, 8, gl.STATIC_DRAW);
expectSame("the error at the end", gl.getError(), gl.NO_ERROR);
`),
  ).toEqual([undefined, undefined]);
});
