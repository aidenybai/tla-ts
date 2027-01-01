import { expect, it } from "vite-plus/test";
import { checkShaders } from "./web-gl-check";

// https://registry.khronos.org/OpenGL/specs/es/2.0/GLSL_ES_Specification_1.00.pdf
it("compiles the shaders of GLSL ES 1.00 and refuses wrong ones", async () => {
  expect(
    await checkShaders(`
const inMain = (body, head = "") => "precision mediump float;\\n" + head + "\\nvoid main() {\\n" + body + "\\n}";
const good = [
  inMain("gl_FragColor = vec4(1.0);"),
  inMain("vec3 color = vec3(0.5); gl_FragColor = vec4(color.bgr, color).xyzw;"),
  inMain("for (int i = 0; i < 3; i++) { if (i == 1) continue; gl_FragColor[i] += float(i); }"),
  inMain("gl_FragColor = vec4(SIZE);", "#define SIZE (1.0 / 2.0)"),
  inMain("gl_FragColor = vec4(twice(2.0));", "float twice(float number);\\nfloat twice(float number) { return number * 2.0; }"),
  inMain("struct Light { vec3 place; float power; } light; light = Light(vec3(0.0), 1.0); gl_FragColor = vec4(light.place, light.power);"),
  inMain("#if defined(GL_ES) && __VERSION__ == 100\\ngl_FragColor = vec4(1.0);\\n#else\\nwrong\\n#endif"),
];
const bad = [
  inMain("gl_FragColor = vec4(1.0)"),
  inMain("gl_FragColor = vec3(1.0);"),
  inMain("float number = 1;"),
  inMain("gl_FragColor = vec4(missing);"),
  inMain("int number = 1; number = number % 2;"),
  inMain("vec2 pair = vec2(1.0); pair.z = 1.0;"),
  inMain("vec2 pair = vec2(1.0); pair.xx = pair;"),
  inMain("float number; while (number < 1.0) { number += 1.0; }\\nconst float same;"),
  inMain("amount = 1.0;", "uniform float amount;"),
  inMain("", "attribute vec4 place;"),
  inMain("", "#error no"),
  "void main() { float number = 1.0; }",
  "precision mediump float; float main_;",
];
good.forEach((source) => expectSame("the shader " + source, isCompiled(gl.FRAGMENT_SHADER, source), true));
bad.forEach((source) => expectSame("the shader " + source, isCompiled(gl.FRAGMENT_SHADER, source), false));
const log = gl.getShaderInfoLog(compile(gl.FRAGMENT_SHADER, inMain("gl_FragColor = vec3(1.0);")));
expectSame("the place in the log " + log, /ERROR: 0:4:/.test(log), true);
`),
  ).toEqual([undefined, undefined]);
});

it("links programs and lists what they use", async () => {
  expect(
    await checkShaders(`
const vertex = "attribute vec4 place; attribute vec2 unused; uniform mat4 turn; varying vec2 spot; void main() { spot = place.xy; gl_Position = turn * place; }";
const fragment = "precision mediump float; struct Light { vec3 color; float power; }; uniform Light lights[2]; uniform float rest[3]; varying vec2 spot; void main() { gl_FragColor = vec4(lights[0].color * lights[1].power, rest[1] + spot.x); }";
const program = link(vertex, fragment, (made) => gl.bindAttribLocation(made, 3, "place"));
expectSame("the status", gl.getProgramParameter(program, gl.LINK_STATUS), true);
expectSame("the attributes", [gl.getProgramParameter(program, gl.ACTIVE_ATTRIBUTES), gl.getActiveAttrib(program, 0).name, gl.getActiveAttrib(program, 0).type, gl.getAttribLocation(program, "place"), gl.getAttribLocation(program, "unused")], [1, "place", gl.FLOAT_VEC4, 3, -1]);
const uniforms = new Map(Array.from({ length: gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) }, (_value, index) => gl.getActiveUniform(program, index)).map((info) => [info.name, info]));
expectSame("the array", [uniforms.get("rest[0]").size, uniforms.get("rest[0]").type], [3, gl.FLOAT]);
expectSame("the matrix", [uniforms.get("turn").size, uniforms.get("turn").type], [1, gl.FLOAT_MAT4]);
expectSame("the member", uniforms.get("lights[1].power").type, gl.FLOAT);
gl.useProgram(program);
gl.uniform1fv(gl.getUniformLocation(program, "rest"), [1, 2, 3, 4]);
expectSame("an element", gl.getUniform(program, gl.getUniformLocation(program, "rest[2]")), 3);
gl.uniform1i(gl.getUniformLocation(program, "rest[1]"), 1);
expectSame("the error for a wrong type", gl.getError(), gl.INVALID_OPERATION);
gl.uniform1f(null, 1);
expectSame("the error for no location", gl.getError(), gl.NO_ERROR);
const other = link(vertex.replaceAll("vec2 spot", "vec3 spot").replace("place.xy", "place.xyz"), fragment);
expectSame("the status with other varyings", gl.getProgramParameter(other, gl.LINK_STATUS), false);
gl.useProgram(other);
expectSame("the error for a program that didn't link", gl.getError(), gl.INVALID_OPERATION);
`),
  ).toEqual([undefined, undefined]);
});
