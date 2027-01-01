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

const SHADERS = `
const gl = canvas.getContext("webgl");
const compile = (kind, source) => {
  const shader = gl.createShader(kind);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
};
const isCompiled = (kind, source) => gl.getShaderParameter(compile(kind, source), gl.COMPILE_STATUS);
const link = (vertex, fragment, prepare = () => {}) => {
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
  prepare(program);
  gl.linkProgram(program);
  return program;
};
const use = (...sources) => {
  const program = link(...sources);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) + gl.getAttachedShaders(program).map((shader) => gl.getShaderInfoLog(shader)));
  gl.useProgram(program);
  return program;
};
const setArray = (place, size, numbers) => {
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(numbers), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(place);
  gl.vertexAttribPointer(place, size, gl.FLOAT, false, 0, 0);
};
`;

export const checkShaders = (script: string) => checkScript(`${SHADERS}${script}`);
