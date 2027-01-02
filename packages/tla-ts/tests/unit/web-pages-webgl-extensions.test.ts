import { expect, it } from "vite-plus/test";
import { checkShaders } from "./web-gl-check";

// https://registry.khronos.org/webgl/extensions/
it("enables extensions of WebGL 1.0", async () => {
  expect(
    await checkShaders(`
const DIVISOR = 0x88fe;
gl.getVertexAttrib(0, DIVISOR);
gl.blendEquation(0x8008);
expectSame("the error without extensions", gl.getError(), gl.INVALID_ENUM);
expectSame("the unknown extension", gl.getExtension("WEBGL_none"), null);
const instances = gl.getExtension("angle_instanced_arrays");
expectSame("the same object", gl.getExtension("ANGLE_instanced_arrays") === instances, true);
const arrays = gl.getExtension("OES_vertex_array_object");
gl.getExtension("EXT_blend_minmax");
gl.getExtension("OES_element_index_uint");
gl.getExtension("OES_standard_derivatives");
const program = use("attribute float down; attribute vec4 shade; varying vec4 tint; void main() { tint = shade; gl_Position = vec4(0.25, down, 0.0, 1.0); gl_PointSize = 1.0; }", "#extension GL_OES_standard_derivatives : require\\nprecision highp float; varying vec4 tint; void main() { gl_FragColor = tint * fwidth(gl_FragCoord.x); }");
const array = arrays.createVertexArrayOES();
arrays.bindVertexArrayOES(array);
const down = gl.getAttribLocation(program, "down");
const shade = gl.getAttribLocation(program, "shade");
setArray(down, 1, [-0.5, 0.5]);
setArray(shade, 4, [1, 0, 0, 1, 0, 0, 1, 1]);
instances.vertexAttribDivisorANGLE(shade, 1);
expectSame("the divisor", gl.getVertexAttrib(shade, DIVISOR), 1);
gl.blendEquation(0x8008);
gl.enable(gl.BLEND);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array([1]), gl.STATIC_DRAW);
instances.drawElementsInstancedANGLE(gl.POINTS, 1, gl.UNSIGNED_INT, 0, 2);
expectSame("the errors of the draw", gl.getError(), gl.NO_ERROR);
expectSame("the mixed instances", [...readPixel(gl, 2, 1), ...readPixel(gl, 2, 0)], "255,0,255,255,0,0,0,0");
instances.vertexAttribDivisorANGLE(down, 1);
instances.drawArraysInstancedANGLE(gl.POINTS, 0, 1, 1);
expectSame("the error without an array for vertices", gl.getError(), gl.INVALID_OPERATION);
arrays.bindVertexArrayOES(null);
expectSame("the default array", gl.getVertexAttrib(down, gl.VERTEX_ATTRIB_ARRAY_ENABLED), false);
`),
  ).toEqual([undefined, undefined]);
});
