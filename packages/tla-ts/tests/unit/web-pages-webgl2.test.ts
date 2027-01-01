import { expect, it } from "vite-plus/test";
import { checkShaders2 } from "./web-gl-check";

// https://registry.khronos.org/webgl/specs/latest/2.0/#3.7.17
it("draws instances from a vertex array object", async () => {
  expect(
    await checkShaders2(`
use("#version 300 es\\nlayout(location = 0) in float side; layout(location = 1) in vec4 shade; flat out vec4 tint; void main() { tint = shade; gl_Position = vec4((float(gl_VertexID) + 0.5) / 2.0 - 1.0 + side, float(gl_InstanceID) - 0.5, 0.0, 1.0); gl_PointSize = 1.0; }", inNew("color = tint;", "flat in vec4 tint;"));
const array = gl.createVertexArray();
gl.bindVertexArray(array);
setArray(1, 4, [1, 0, 0, 1, 0, 0, 1, 1]);
gl.vertexAttribDivisor(1, 1);
gl.bindVertexArray(null);
expectSame("the default array", gl.getVertexAttrib(1, gl.VERTEX_ATTRIB_ARRAY_ENABLED), false);
gl.bindVertexArray(array);
expectSame("the divisor", gl.getVertexAttrib(1, gl.VERTEX_ATTRIB_ARRAY_DIVISOR), 1);
gl.drawArraysInstanced(gl.POINTS, 0, 2, 2);
expectSame("the rows", [...readPixel(gl, 0, 0), ...readPixel(gl, 1, 1), ...readPixel(gl, 2, 0)], "255,0,0,255,0,0,255,255,0,0,0,0");
gl.deleteVertexArray(array);
expectSame("the array after the deletion", gl.getParameter(gl.VERTEX_ARRAY_BINDING), null);
`),
  ).toEqual([undefined, undefined]);
});

it("reads integer textures, uniform blocks and arrays of layers", async () => {
  expect(
    await checkShaders2(`
const program = use(POINT, inNew("uvec4 texel = texelFetch(numbers, ivec2(1, 0), 0); color = vec4(float(texel.r % 7u) / 255.0, scale * weights[1].x, texture(layers, vec3(0.5, 0.5, 1.0)).r, float(texel.g >> 2) / 255.0);", "uniform highp usampler2D numbers; uniform highp sampler2DArray layers; layout(std140) uniform Weights { float scale; vec2 weights[2]; };"));
gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16UI, 2, 1, 0, gl.RG_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array([0, 0, 65535, 1000]));
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
gl.activeTexture(gl.TEXTURE1);
gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture());
gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, 1, 1, 2);
gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 1, 1, 1, 1, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([204]));
gl.uniform1i(gl.getUniformLocation(program, "layers"), 1);
const index = gl.getUniformBlockIndex(program, "Weights");
expectSame("the size of the block", gl.getActiveUniformBlockParameter(program, index, gl.UNIFORM_BLOCK_DATA_SIZE), 48);
gl.uniformBlockBinding(program, index, 2);
gl.drawArrays(gl.POINTS, 0, 1);
expectSame("the error without a buffer", gl.getError(), gl.INVALID_OPERATION);
const buffer = gl.createBuffer();
gl.bindBufferBase(gl.UNIFORM_BUFFER, 2, buffer);
gl.bufferData(gl.UNIFORM_BUFFER, new Float32Array([0.5, 0, 0, 0, 0, 0, 0, 0, 0.4, 0, 0, 0]), gl.STATIC_DRAW);
gl.drawArrays(gl.POINTS, 0, 1);
expectSame("the pixel", readPixel(gl, 0, 0), [65535 % 7, 51, 204, 250]);
`),
  ).toEqual([undefined, undefined]);
});

it("samples textures of packed floats", async () => {
  expect(
    await checkShaders2(`
use(POINT, inNew("color = texelFetch(floats, ivec2(0), 0);", "uniform highp sampler2D floats;"));
const sample = (format, type, number) => {
  gl.texImage2D(gl.TEXTURE_2D, 0, format, 1, 1, 0, gl.RGB, type, new Uint32Array([number]));
  gl.drawArrays(gl.POINTS, 0, 1);
  return readPixel(gl, 0, 0);
};
gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
expectSame("the small floats", sample(gl.R11F_G11F_B10F, gl.UNSIGNED_INT_10F_11F_11F_REV, 15 * 2 ** 6 + 13 * 2 ** 17), "255,64,0,255");
expectSame("the floats that share an exponent", sample(gl.RGB9_E5, gl.UNSIGNED_INT_5_9_9_9_REV, 256 + 64 * 2 ** 18 + 16 * 2 ** 27), "255,0,64,255");
gl.readPixels(0, 0, 1, 1, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array(4));
expectSame("the error for luminance", gl.getError(), gl.INVALID_ENUM);
`),
  ).toEqual([undefined, undefined]);
});
