import { expect, it } from "vite-plus/test";
import { checkShaders } from "./web-gl-check";

it("draws triangles with a shader", async () => {
  expect(
    await checkShaders(`
const program = use("attribute vec2 place; attribute vec3 color; varying vec3 shade; void main() { shade = color; gl_Position = vec4(place, 0.0, 1.0); }", "precision mediump float; varying vec3 shade; void main() { gl_FragColor = vec4(shade, 1.0); }");
const place = gl.getAttribLocation(program, "place");
const color = gl.getAttribLocation(program, "color");
setArray(place, 2, [-1, -1, 1, -1, -1, 1, 1, 1]);
setArray(color, 3, [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
const near = (found, expected) => found.every((channel, index) => Math.abs(channel - expected[index]) <= 1);
expectSame("the first pixel " + readPixel(gl, 0, 0), near(Array.from(readPixel(gl, 0, 0)), [32, 64, 0, 255]), true);
expectSame("the last pixel " + readPixel(gl, 3, 1), near(Array.from(readPixel(gl, 3, 1)), [223, 191, 0, 255]), true);
gl.clear(gl.COLOR_BUFFER_BIT);
gl.enable(gl.CULL_FACE);
gl.frontFace(gl.CW);
gl.drawArrays(gl.TRIANGLES, 0, 3);
expectSame("the culled triangle", readPixel(gl, 0, 0), "0,0,0,0");
gl.drawArrays(gl.TEXTURE_2D, 0, 3);
expectSame("the error for no mode", gl.getError(), gl.INVALID_ENUM);
gl.drawArrays(gl.TRIANGLES, 0, -1);
expectSame("the error for a negative count", gl.getError(), gl.INVALID_VALUE);
`),
  ).toEqual([undefined, undefined]);
});

it("blends, tests depth and samples textures", async () => {
  expect(
    await checkShaders(`
const program = use("attribute float depth; void main() { gl_Position = vec4(0.0, 0.0, depth, 1.0); gl_PointSize = 16.0; }", "precision mediump float; uniform sampler2D image; uniform vec4 tint; void main() { gl_FragColor = texture2D(image, gl_FragCoord.xy / vec2(4.0, 2.0)) * tint; }");
gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]));
const draw = (depth, ...tint) => {
  gl.vertexAttrib1f(gl.getAttribLocation(program, "depth"), depth);
  gl.uniform4f(gl.getUniformLocation(program, "tint"), ...tint);
  gl.drawArrays(gl.POINTS, 0, 1);
};
draw(0, 1, 1, 1, 1);
expectSame("a texture without all of its levels", readPixel(gl, 0, 0), "0,0,0,255");
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
gl.enable(gl.DEPTH_TEST);
draw(0, 1, 1, 1, 1);
expectSame("the texels", [...readPixel(gl, 1, 0), ...readPixel(gl, 2, 0)], "255,0,0,255,0,255,0,255");
draw(0.5, 0, 0, 0, 1);
expectSame("the pixel in front", readPixel(gl, 0, 0), "255,0,0,255");
gl.enable(gl.BLEND);
gl.blendFunc(gl.ZERO, gl.SRC_ALPHA);
draw(-0.5, 1, 1, 1, 0.2);
expectSame("the mixed pixel", readPixel(gl, 0, 0), "51,0,0,51");
`),
  ).toEqual([undefined, undefined]);
});
