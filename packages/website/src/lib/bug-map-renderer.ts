import {
  CUBE_FRAGMENT,
  CUBE_VERTEX,
  GLOW_FRAGMENT,
  GLOW_VERTEX,
  LINK_FRAGMENT,
  LINK_VERTEX,
  TRAIL_FRAGMENT,
  TRAIL_VERTEX,
} from "./bug-map-shaders";
import type { Place } from "./bug-map";

type Program = ReturnType<typeof createProgram>;

export interface Edge {
  from: number;
  to: number;
}

export interface Frame {
  width: number;
  height: number;
  yaw: number;
  pitch: number;
  scale: number;
  top: number;
  left: number;
  ignition: number;
  ripple: { place: Place; age: number };
  head: { place: Place; at: number; power: number };
  isDark: boolean;
  paper: Place;
  dim: number;
  states: Float32Array;
  focus: number;
  /** How far the cubes have gathered into the count, from 0 to 1. */
  gather: number;
}

export interface Formation {
  places: Place[];
  /** How wide each cube is. */
  size: number;
}

const CUBE_SIDES: { normal: Place; right: Place; down: Place }[] = [
  { normal: [0, 0, 1], right: [1, 0, 0], down: [0, 1, 0] },
  { normal: [0, 0, -1], right: [-1, 0, 0], down: [0, 1, 0] },
  { normal: [1, 0, 0], right: [0, 0, -1], down: [0, 1, 0] },
  { normal: [-1, 0, 0], right: [0, 0, 1], down: [0, 1, 0] },
  { normal: [0, 1, 0], right: [1, 0, 0], down: [0, 0, 1] },
  { normal: [0, -1, 0], right: [1, 0, 0], down: [0, 0, -1] },
];
const SQUARE = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
const CUBE_SIZE = 0.0135;
const MIN_CUBE_PX = 3.6;

const createProgram = (gl: WebGL2RenderingContext, vertex: string, fragment: string) => {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) continue;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  const uniforms = new Map<string, WebGLUniformLocation | null>();
  const locate = (name: string) => {
    if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(program, name));
    return uniforms.get(name) ?? null;
  };
  return { program, locate };
};

const createBuffer = (gl: WebGL2RenderingContext, values: Float32Array) => {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, values, gl.DYNAMIC_DRAW);
  return buffer;
};

interface Layout {
  buffer: WebGLBuffer;
  sizes: number[];
  isInstanced: boolean;
}

const createArray = (gl: WebGL2RenderingContext, layouts: Layout[]) => {
  const array = gl.createVertexArray();
  gl.bindVertexArray(array);
  let location = 0;
  for (const layout of layouts) {
    gl.bindBuffer(gl.ARRAY_BUFFER, layout.buffer);
    const stride = layout.sizes.reduce((total, size) => total + size, 0) * 4;
    let offset = 0;
    for (const size of layout.sizes) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
      gl.vertexAttribDivisor(location, layout.isInstanced ? 1 : 0);
      offset += size * 4;
      location++;
    }
  }
  return array;
};

const getCube = () =>
  CUBE_SIDES.flatMap((side) =>
    Array.from({ length: 6 }, (_corner, index) => {
      const across = SQUARE[index * 2];
      const along = SQUARE[index * 2 + 1];
      const corner = side.normal.map(
        (value, axis) =>
          value / 2 + side.right[axis] * (across - 0.5) + side.down[axis] * (along - 0.5),
      );
      return [...corner, ...side.normal, across, along];
    }).flat(),
  );

export const createRenderer = (
  gl: WebGL2RenderingContext,
  places: Place[],
  edges: Edge[],
  route: Place[],
  formation: Formation | undefined,
) => {
  const cubes = createProgram(gl, CUBE_VERTEX, CUBE_FRAGMENT);
  const links = createProgram(gl, LINK_VERTEX, LINK_FRAGMENT);
  const trail = createProgram(gl, TRAIL_VERTEX, TRAIL_FRAGMENT);
  const glow = createProgram(gl, GLOW_VERTEX, GLOW_FRAGMENT);

  const cube = createBuffer(gl, new Float32Array(getCube()));
  const strip = createBuffer(
    gl,
    new Float32Array(SQUARE.map((value, index) => (index % 2 ? value * 2 - 1 : value))),
  );
  const square = createBuffer(gl, new Float32Array(SQUARE.map((value) => value * 2 - 1)));
  const bugs = createBuffer(
    gl,
    new Float32Array(places.flatMap((place, index) => [...place, (index * 0.618034) % 1])),
  );
  const counted = createBuffer(gl, new Float32Array((formation?.places ?? places).flat()));
  const bugStates = createBuffer(gl, new Float32Array(places.length * 2));
  const ends = createBuffer(
    gl,
    new Float32Array(edges.flatMap((edge) => [...places[edge.from], ...places[edge.to]])),
  );
  const linkValues = new Float32Array(edges.length * 2);
  const linkStates = createBuffer(gl, linkValues);
  const pieces = createBuffer(
    gl,
    new Float32Array(
      route.flatMap((place, index) => [...place, ...route[(index + 1) % route.length]]),
    ),
  );
  const trailValues = new Float32Array(route.length);
  const trailStates = createBuffer(gl, trailValues);

  const cubeArray = createArray(gl, [
    { buffer: cube, sizes: [3, 3, 2], isInstanced: false },
    { buffer: bugs, sizes: [4], isInstanced: true },
    { buffer: bugStates, sizes: [2], isInstanced: true },
    { buffer: counted, sizes: [3], isInstanced: true },
  ]);
  const linkArray = createArray(gl, [
    { buffer: strip, sizes: [2], isInstanced: false },
    { buffer: ends, sizes: [3, 3], isInstanced: true },
    { buffer: linkStates, sizes: [2], isInstanced: true },
  ]);
  const trailArray = createArray(gl, [
    { buffer: strip, sizes: [2], isInstanced: false },
    { buffer: pieces, sizes: [3, 3], isInstanced: true },
    { buffer: trailStates, sizes: [1], isInstanced: true },
  ]);
  const glowArray = createArray(gl, [
    { buffer: square, sizes: [2], isInstanced: false },
    { buffer: bugs, sizes: [4], isInstanced: true },
    { buffer: bugStates, sizes: [2], isInstanced: true },
    { buffer: counted, sizes: [3], isInstanced: true },
  ]);

  const update = (buffer: WebGLBuffer, values: Float32Array) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, values);
  };

  const start = (shader: Program, frame: Frame) => {
    const locate = shader.locate;
    gl.useProgram(shader.program);
    gl.uniform2f(locate("view"), frame.width, frame.height);
    gl.uniform4f(
      locate("turn"),
      Math.cos(frame.yaw),
      Math.sin(frame.yaw),
      Math.cos(frame.pitch),
      Math.sin(frame.pitch),
    );
    gl.uniform3f(locate("frame"), frame.scale, frame.top, frame.left);
    gl.uniform1f(locate("ignition"), frame.ignition);
    gl.uniform4f(locate("ripple"), ...frame.ripple.place, frame.ripple.age);
    gl.uniform4f(locate("head"), ...frame.head.place, frame.head.power);
    gl.uniform3f(locate("origin"), ...route[0]);
    gl.uniform3f(locate("paper"), ...frame.paper);
    gl.uniform1f(locate("dark"), Number(frame.isDark));
    gl.uniform1f(locate("dim"), frame.dim);
    gl.uniform2f(locate("gather"), frame.gather, formation?.size ?? 0);
    gl.uniform1f(locate("size"), Math.max(CUBE_SIZE, MIN_CUBE_PX / frame.scale));
  };

  return (frame: Frame) => {
    for (const [index, edge] of edges.entries()) {
      linkValues[index * 2] = Math.min(frame.states[edge.from * 2], frame.states[edge.to * 2]);
      linkValues[index * 2 + 1] = Number(edge.from === frame.focus || edge.to === frame.focus);
    }
    for (let index = 0; index < route.length; index++) {
      const behind = (frame.head.at - index + route.length) % route.length;
      trailValues[index] = (behind / route.length) * 14;
    }
    update(bugStates, frame.states);
    update(linkStates, linkValues);
    update(trailStates, trailValues);

    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    start(cubes, frame);
    gl.bindVertexArray(cubeArray);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, places.length);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    start(links, frame);
    gl.uniform1f(links.locate("width"), 0.9);
    gl.bindVertexArray(linkArray);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, edges.length);

    start(glow, frame);
    gl.uniform1f(glow.locate("isComet"), 0);
    gl.bindVertexArray(glowArray);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, places.length);

    if (frame.head.power === 0) return;
    gl.disable(gl.DEPTH_TEST);
    start(trail, frame);
    gl.bindVertexArray(trailArray);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, route.length);
    start(glow, frame);
    gl.uniform1f(glow.locate("isComet"), 1);
    gl.bindVertexArray(glowArray);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);
  };
};
