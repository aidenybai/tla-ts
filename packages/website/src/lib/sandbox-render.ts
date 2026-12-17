import { cross, type Frame, type Shape, type Vec3 } from "./sandbox-figure";

export const KIND = {
  plain: 0,
  box: 1,
  track: 2,
  floor: 3,
  visor: 4,
  robotHead: 5,
  heart: 6,
  shadow: 7,
  wire: 9,
  checks: 10,
};

export const isDark = () => document.documentElement.classList.contains("dark");

const THEMES = {
  light: { void: [1, 1, 1], line: [0.0103, 0.513, 0.9595], edge: 1.25 },
  dark: { void: [0.098, 0.098, 0.094], line: [0.3, 0.631, 1.0], edge: 1.25 },
  screen: { void: [0.012, 0.024, 0.043], line: [0.42, 0.74, 1.0], edge: 0.85 },
};

export interface Genie {
  from: number[];
  mouth: number;
  bend: number;
  length: number;
  bent: number;
  poured: number;
  narrow: number;
}

const VERTEX = `#version 300 es
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
uniform mat4 uViewProjection;
uniform mat4 uModel;
uniform mat3 uNormals;
uniform vec3 uGenieFrom;
uniform vec2 uGenie;
uniform vec3 uGenieAt;
uniform vec2 uGenieWay;
out vec3 vNormal;
out vec3 vLocal;
out vec3 vWorld;
void main() {
  vLocal = position;
  vNormal = normalize(uNormals * normal);
  vec4 world = uModel * vec4(position, 1.0);
  vWorld = world.xyz;
  vec2 away = world.xz - uGenieFrom.xy;
  float beyond = dot(away, uGenieWay) - uGenieFrom.z;
  if (uGenie.x > 0.0 && beyond > 0.0) {
    vec2 across = vec2(-uGenieWay.y, uGenieWay.x);
    float along = beyond - uGenieAt.y * uGenie.y;
    float past = max(along, 0.0);
    float open = 0.5 - 0.5 * cos(3.14159265 * clamp(past / uGenie.x, 0.0, 1.0));
    float width = mix(1.0, mix(uGenieAt.z, 1.0, open), uGenieAt.x);
    world.xz =
      uGenieFrom.xy + uGenieWay * (uGenieFrom.z + past) + across * dot(away, across) * width;
    world.y *= smoothstep(-1.5, 1.5, along);
  }
  gl_Position = uViewProjection * world;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vLocal;
in vec3 vWorld;
uniform int uKind;
uniform vec3 uTone;
uniform float uAlpha;
uniform float uCheer;
uniform float uBlink;
// Dazed: the eyes are crosses.
uniform float uDizzy;
// Wireframes: 1 draws a fill flat white, unlit, behind its lines.
uniform float uFlat;
// A visor on the front (+z) that a wireframe's lines leave clear:
// centre height, half width, half height, corner. Zero width for none.
uniform vec4 uVisor;
uniform vec3 uCamera;
uniform vec2 uFog;
uniform float uEdge;
out vec4 fragment;

// The void things fade into, and every line's colour, set for the theme.
uniform vec3 uVoid;
uniform vec3 uLine;
#define VOID uVoid
const vec3 SUN = normalize(vec3(-0.35, 1.0, 0.55));
// Every line, the models' wireframes included: the app's button blue,
// #3981ED in Display P3, which is #0383F5 in the canvas's sRGB; lighter in
// the dark.
#define LINE uLine
const vec3 INK = vec3(0.07, 0.08, 0.08);
const vec3 EYE = vec3(0.918, 0.965, 1.0);
const vec3 GLOW = vec3(0.435, 0.655, 0.788);
const vec3 TRIM = vec3(0.498, 0.529, 0.576);
// As bright and vivid as the screen allows: hot pink at the top to pure red
// at the point.
const vec3 HEART_TOP = vec3(1.0, 0.36, 0.62);
const vec3 HEART_POINT = vec3(1.0, 0.04, 0.24);

float inside(float distance) {
  return clamp(0.5 - distance / max(fwidth(distance), 1e-5), 0.0, 1.0);
}

float rounded(vec2 point, vec2 half_size, float corner) {
  vec2 past = abs(point) - half_size + corner;
  return min(max(past.x, past.y), 0.0) + length(max(past, 0.0)) - corner;
}

// A box's edges, about \`pixels\` wide on screen at any distance: on each
// face, where either of the face's two other coordinates nears the edge.
float edges(vec3 local, float pixels) {
  vec3 a = abs(local);
  vec3 near = 1.0 - a;
  vec3 width = fwidth(a) * pixels;
  vec3 line = 1.0 - smoothstep(width * 0.5, width * 1.5, near);
  if (a.x >= a.y && a.x >= a.z) return max(line.y, line.z);
  if (a.y >= a.z) return max(line.x, line.z);
  return max(line.x, line.y);
}

// Grid lines every \`size\` in the world's x and z, about a pixel wide.
float grid(vec2 at, float size) {
  vec2 cell = at / size;
  vec2 off = abs(fract(cell - 0.5) - 0.5) / max(fwidth(cell), vec2(1e-5));
  return 1.0 - clamp(min(off.x, off.y), 0.0, 1.0);
}

void main() {
  float distance = length(uCamera - vWorld);
  float fog = smoothstep(uFog.x, uFog.y, distance);

  if (uKind == ${KIND.shadow}) {
    // A soft shadow in its tone (black, or a tint), blended over the ground.
    float fade = 1.0 - smoothstep(0.3, 1.0, length(vLocal.xz));
    float dark = 0.12 * fade * uAlpha;
    fragment = vec4(uTone * dark, dark);
    return;
  }
  if (uKind == ${KIND.wire}) {
    // A wireframe's edges, dark, but not across its visor.
    if (uVisor.y > 0.0 && vLocal.z > 0.0 && rounded(vLocal.xy - vec2(0.0, uVisor.x), uVisor.yz + 0.04, uVisor.w) < 0.0) discard;
    // Far away, fading into the sky behind the game.
    fragment = vec4(mix(VOID, LINE, 0.82) * (1.0 - fog), 1.0 - fog);
    return;
  }
  if (uKind == ${KIND.checks}) {
    vec2 check = vWorld.xz / 2.25;
    vec2 wave = abs(fract(check * 0.5) - 0.5) * 2.0;
    vec2 soft = max(fwidth(check), vec2(1e-5));
    vec2 side = smoothstep(0.5 - soft, 0.5 + soft, wave);
    float lit = side.x + side.y - 2.0 * side.x * side.y;
    float there = 0.03 * lit * (1.0 - smoothstep(14.0, 70.0, distance));
    fragment = vec4(mix(LINE, vec3(1.0), 0.35) * there, there);
    return;
  }
  if (uKind == ${KIND.floor}) {
    // The void's floor: a faint wire grid, fading away.
    float lines = max(grid(vWorld.xz, 2.0) * 0.35, grid(vWorld.xz, 10.0) * 0.5);
    float fade = 1.0 - smoothstep(18.0, 60.0, distance);
    // The floor itself fades into the sky with distance, so there's no edge
    // at the horizon.
    float there = 1.0 - smoothstep(28.0, 75.0, distance);
    fragment = vec4(mix(VOID, LINE, lines * 0.13 * fade) * there, there);
    return;
  }

  vec3 normal = normalize(vNormal);
  vec3 tone = uTone;
  vec3 seen = normalize(uCamera - vWorld);
  float facing = dot(normal, SUN);
  float lit = mix(mix(0.8, 1.0, smoothstep(-0.1, 0.6, facing)), 1.0, uFlat);
  float rim = pow(1.0 - max(dot(normal, seen), 0.0), 2.5) * (1.0 - uFlat);
  vec3 color = tone * lit;

  if (uKind == ${KIND.box} || uKind == ${KIND.track}) {
    // Flat light faces, brightest on top, with crisp dark edges.
    // Whites, with only a whisper of shade on the sides.
    color = tone * mix(0.985, 1.0, smoothstep(0.5, 0.9, normal.y)) * mix(0.995, 1.0, smoothstep(-0.2, 0.6, facing));
    // A wire grid on every face, on the face's own plane: every metre on the
    // track's top, every half metre on the walls, barriers and sides.
    vec3 axis = abs(normal);
    vec2 plane = axis.y > 0.5 ? vWorld.xz : axis.x > 0.5 ? vWorld.zy : vWorld.xy;
    bool isTop = uKind == ${KIND.track} && normal.y > 0.5;
    color = mix(color, LINE, grid(plane, isTop ? 1.0 : 0.5) * (isTop ? 0.07 : 0.16));
    color = mix(color, LINE, edges(vLocal, uEdge) * 0.85);
  }
  if (uKind == ${KIND.plain}) {
    // Soft-lit, with a faint dark rim so it reads against the light.
    color = tone * lit * (1.0 - 0.12 * rim);
  }
  if (uKind == ${KIND.visor} || uKind == ${KIND.robotHead}) {
    // A visor with two glowing eyes on the front, as on the robots.
    bool isRobot = uKind == ${KIND.robotHead};
    vec2 half_visor = isRobot ? vec2(0.64, 0.32) : vec2(0.62, 0.36);
    vec2 face = vLocal.xy - vec2(0.0, isRobot ? 0.01 : 0.05);
    float front = step(0.0, vLocal.z);
    // The white bot's head has a pale band at its base, as the guide's does.
    // Wireframes leave the shell plain.
    if (!isRobot && uFlat < 0.5) color = mix(color, vec3(0.86, 0.875, 0.9) * lit, inside(vLocal.y + 0.6));
    if (isRobot && uFlat < 0.5) {
      color = mix(color, TRIM * lit, inside(vLocal.y + 0.44));
      color = mix(color, vec3(0.6, 0.631, 0.675) * lit, front * inside(rounded(face, half_visor + 0.06, 0.28)));
    }
    float visor = front * inside(rounded(face, half_visor, 0.22));
    vec2 eye = vec2(abs(face.x) - (isRobot ? 0.25 : 0.24), face.y);
    float tall = (isRobot ? 0.2 : 0.17) * (1.0 - 0.9 * uBlink) * (1.0 - 0.45 * uCheer);
    float shape = rounded(eye, vec2(0.085, tall), min(0.085, tall));
    float outward = eye.x / 0.085;
    shape = max(shape, mix(-tall - 0.1, tall - 0.06 - 1.1 * outward * outward * tall, uCheer) - eye.y);
    // Dazed: each eye a cross.
    vec2 slash = vec2(eye.x + eye.y, eye.y - eye.x) * 0.7071;
    vec2 back_slash = vec2(eye.x - eye.y, eye.x + eye.y) * 0.7071;
    float cross_eye = min(rounded(slash, vec2(0.11, 0.026), 0.026), rounded(back_slash, vec2(0.11, 0.026), 0.026));
    shape = mix(shape, cross_eye, step(0.5, uDizzy));
    vec3 screen = mix(INK, GLOW, 0.35 * (1.0 - smoothstep(0.0, 0.08, shape)));
    screen = mix(screen, EYE, inside(shape));
    color = mix(color * (1.0 - 0.15 * rim), screen, visor);
  }
  if (uKind == ${KIND.heart}) {
    // Vivid but matte: the bright gradient with only a gentle shade from
    // the light and towards the edges, so it stays round without looking
    // like plastic. (Its normals may face either way, so they're turned to
    // the camera first.)
    float down = smoothstep(0.3, -0.3, vLocal.y);
    vec3 gradient = mix(HEART_TOP, HEART_POINT, down);
    vec3 toward = dot(normal, seen) < 0.0 ? -normal : normal;
    float edge = 1.0 - abs(dot(toward, seen));
    float shade = mix(0.92, 1.03, smoothstep(-0.3, 0.7, dot(toward, SUN)));
    color = min(gradient * shade * (1.0 - 0.16 * edge * edge), vec3(1.0));
    // Far hearts stay vivid: they fade into the sky much less.
    fog *= 0.35;
  }
  // Far away, fading into the sky behind the game.
  float near = (1.0 - fog) * uAlpha;
  fragment = vec4(color * near, near);
}`;

interface Mesh {
  readonly vertexArray: WebGLVertexArrayObject;
  readonly count: number;
  readonly mode: number;
}

export interface Wire {
  readonly fill: Mesh;
  readonly lines: Mesh;
}

export interface Look {
  readonly tone: number[];
  readonly kind?: number;
  readonly alpha?: number;
  readonly cheer?: number;
  readonly visor?: number[];
  readonly isFlat?: boolean;
}

const getGridEdges = (shape: Shape, around: number) => {
  const rows = shape.positions.length / 3 / around;
  const edges: number[] = [];
  for (let row = 0; row < rows; row += 1)
    for (let column = 0; column < around; column += 1) {
      const here = row * around + column;
      edges.push(here, row * around + ((column + 1) % around));
      if (row + 1 < rows) edges.push(here, here + around);
    }
  return edges;
};

const getParallel = (reach: number, aspect: number, near: number, far: number) =>
  new Float32Array([
    1 / (reach * aspect),
    0,
    0,
    0,
    0,
    1 / reach,
    0,
    0,
    0,
    0,
    2 / (near - far),
    0,
    0,
    0,
    (far + near) / (near - far),
    1,
  ]);

const getPerspective = (
  reach: number,
  aspect: number,
  distance: number,
  near: number,
  far: number,
) =>
  new Float32Array([
    distance / (reach * aspect),
    0,
    0,
    0,
    0,
    distance / reach,
    0,
    0,
    0,
    0,
    (far + near) / (near - far),
    -1,
    0,
    0,
    (2 * far * near) / (near - far),
    0,
  ]);

export const getCameraAxes = (eye: Vec3, target: Vec3) => {
  const away = { x: eye.x - target.x, y: eye.y - target.y, z: eye.z - target.z };
  const length = Math.hypot(away.x, away.y, away.z);
  const back = { x: away.x / length, y: away.y / length, z: away.z / length };
  const side = cross({ x: 0, y: 1, z: 0 }, back);
  const width = Math.hypot(side.x, side.y, side.z);
  const right = { x: side.x / width, y: side.y / width, z: side.z / width };
  return { right, up: cross(back, right), back };
};

const getDot = (first: Vec3, second: Vec3) =>
  first.x * second.x + first.y * second.y + first.z * second.z;

const getView = (eye: Vec3, target: Vec3) => {
  const axes = getCameraAxes(eye, target);
  return new Float32Array([
    axes.right.x,
    axes.up.x,
    axes.back.x,
    0,
    axes.right.y,
    axes.up.y,
    axes.back.y,
    0,
    axes.right.z,
    axes.up.z,
    axes.back.z,
    0,
    -getDot(axes.right, eye),
    -getDot(axes.up, eye),
    -getDot(axes.back, eye),
    1,
  ]);
};

const multiply = (first: Float32Array, second: Float32Array) => {
  const product = new Float32Array(16);
  for (let column = 0; column < 4; column += 1)
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let index = 0; index < 4; index += 1)
        sum += first[index * 4 + row] * second[column * 4 + index];
      product[column * 4 + row] = sum;
    }
  return product;
};

export const createRenderer = (canvas: HTMLCanvasElement, isScreen: boolean) => {
  const webgl = canvas.getContext("webgl2", {
    antialias: true,
    alpha: true,
    premultipliedAlpha: true,
  });
  if (!webgl) return undefined;
  const program = webgl.createProgram();
  const vertex = webgl.createShader(webgl.VERTEX_SHADER);
  const fragment = webgl.createShader(webgl.FRAGMENT_SHADER);
  if (!vertex || !fragment) return undefined;
  webgl.shaderSource(vertex, VERTEX);
  webgl.shaderSource(fragment, FRAGMENT);
  webgl.compileShader(vertex);
  webgl.compileShader(fragment);
  webgl.attachShader(program, vertex);
  webgl.attachShader(program, fragment);
  webgl.linkProgram(program);
  if (!webgl.getProgramParameter(program, webgl.LINK_STATUS)) return undefined;
  webgl.useProgram(program);
  webgl.enable(webgl.DEPTH_TEST);
  webgl.clearColor(0, 0, 0, 0);

  const uniforms = {
    viewProjection: webgl.getUniformLocation(program, "uViewProjection"),
    model: webgl.getUniformLocation(program, "uModel"),
    normals: webgl.getUniformLocation(program, "uNormals"),
    kind: webgl.getUniformLocation(program, "uKind"),
    tone: webgl.getUniformLocation(program, "uTone"),
    alpha: webgl.getUniformLocation(program, "uAlpha"),
    cheer: webgl.getUniformLocation(program, "uCheer"),
    blink: webgl.getUniformLocation(program, "uBlink"),
    dizzy: webgl.getUniformLocation(program, "uDizzy"),
    flat: webgl.getUniformLocation(program, "uFlat"),
    visor: webgl.getUniformLocation(program, "uVisor"),
    camera: webgl.getUniformLocation(program, "uCamera"),
    fog: webgl.getUniformLocation(program, "uFog"),
    edge: webgl.getUniformLocation(program, "uEdge"),
    void: webgl.getUniformLocation(program, "uVoid"),
    line: webgl.getUniformLocation(program, "uLine"),
    genie: webgl.getUniformLocation(program, "uGenie"),
    genieAt: webgl.getUniformLocation(program, "uGenieAt"),
    genieFrom: webgl.getUniformLocation(program, "uGenieFrom"),
    genieWay: webgl.getUniformLocation(program, "uGenieWay"),
  };

  const store = (shape: Shape, lines?: number[]): Mesh => {
    const indices = lines ?? shape.indices;
    const vertexArray = webgl.createVertexArray();
    webgl.bindVertexArray(vertexArray);
    for (const [location, values] of [shape.positions, shape.normals].entries()) {
      webgl.bindBuffer(webgl.ARRAY_BUFFER, webgl.createBuffer());
      webgl.bufferData(webgl.ARRAY_BUFFER, new Float32Array(values), webgl.STATIC_DRAW);
      webgl.enableVertexAttribArray(location);
      webgl.vertexAttribPointer(location, 3, webgl.FLOAT, false, 0, 0);
    }
    webgl.bindBuffer(webgl.ELEMENT_ARRAY_BUFFER, webgl.createBuffer());
    webgl.bufferData(webgl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), webgl.STATIC_DRAW);
    return { vertexArray, count: indices.length, mode: lines ? webgl.LINES : webgl.TRIANGLES };
  };

  const storeWire = (shape: Shape, around: number): Wire => ({
    fill: store(shape),
    lines: store(shape, getGridEdges(shape, around)),
  });

  let viewProjection = new Float32Array(16);

  const project = (point: Vec3) => {
    const getCell = (row: number) =>
      viewProjection[row] * point.x +
      viewProjection[4 + row] * point.y +
      viewProjection[8 + row] * point.z +
      viewProjection[12 + row];
    return { x: 0.5 + (0.5 * getCell(0)) / getCell(3), y: 0.5 - (0.5 * getCell(1)) / getCell(3) };
  };

  const begin = (eye: Vec3, target: Vec3, reach: number, isPerspective = false, fog = [22, 70]) => {
    const ratio = Math.min(devicePixelRatio, 2);
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    webgl.viewport(0, 0, width, height);
    webgl.clear(webgl.COLOR_BUFFER_BIT | webgl.DEPTH_BUFFER_BIT);
    const aspect = width / Math.max(height, 1);
    viewProjection = multiply(
      isPerspective
        ? getPerspective(
            reach,
            aspect,
            Math.hypot(eye.x - target.x, eye.y - target.y, eye.z - target.z),
            0.3,
            Math.max(120, fog[1] * 1.5),
          )
        : getParallel(reach, aspect, 0.3, 120),
      getView(eye, target),
    );
    webgl.uniformMatrix4fv(uniforms.viewProjection, false, viewProjection);
    webgl.uniform3f(uniforms.camera, eye.x, eye.y, eye.z);
    webgl.uniform2f(uniforms.fog, fog[0], fog[1]);
    webgl.uniform2f(uniforms.genie, 0, 0);
    webgl.uniform2f(uniforms.genieWay, 1, 0);
    const theme = isScreen ? THEMES.screen : isDark() ? THEMES.dark : THEMES.light;
    webgl.uniform3fv(uniforms.void, theme.void);
    webgl.uniform3fv(uniforms.line, theme.line);
    webgl.uniform1f(uniforms.edge, theme.edge);
    webgl.disable(webgl.BLEND);
    webgl.depthMask(true);
    return aspect;
  };

  const pour = (genie: Genie) => {
    webgl.uniform3f(uniforms.genieFrom, genie.from[0], genie.from[1], genie.mouth);
    webgl.uniform2f(uniforms.genie, genie.bend, genie.length);
    webgl.uniform3f(uniforms.genieAt, genie.bent, genie.poured, genie.narrow);
  };

  const turn = (way: number[]) => webgl.uniform2f(uniforms.genieWay, way[0], way[1]);

  const draw = (mesh: Mesh, frame: Frame, look: Look) => {
    webgl.uniformMatrix4fv(uniforms.model, false, [
      ...[frame.right, frame.up, frame.forward].flatMap((axis) => [axis.x, axis.y, axis.z, 0]),
      frame.origin.x,
      frame.origin.y,
      frame.origin.z,
      1,
    ]);
    webgl.uniformMatrix3fv(
      uniforms.normals,
      false,
      [
        cross(frame.up, frame.forward),
        cross(frame.forward, frame.right),
        cross(frame.right, frame.up),
      ].flatMap((axis) => [axis.x, axis.y, axis.z]),
    );
    webgl.uniform1i(uniforms.kind, look.kind ?? KIND.plain);
    webgl.uniform3fv(uniforms.tone, look.tone);
    webgl.uniform1f(uniforms.alpha, look.alpha ?? 1);
    webgl.uniform1f(uniforms.cheer, look.cheer ?? 0);
    webgl.uniform1f(uniforms.blink, 0);
    webgl.uniform1f(uniforms.dizzy, 0);
    webgl.uniform1f(uniforms.flat, look.isFlat ? 1 : 0);
    webgl.uniform4fv(uniforms.visor, look.visor ?? [0, 0, 0, 0]);
    webgl.bindVertexArray(mesh.vertexArray);
    webgl.drawElements(mesh.mode, mesh.count, webgl.UNSIGNED_SHORT, 0);
  };

  const drawWire = (shape: Wire, frame: Frame, look: Look) => {
    webgl.enable(webgl.POLYGON_OFFSET_FILL);
    webgl.polygonOffset(1, 1);
    draw(shape.fill, frame, { ...look, isFlat: true });
    webgl.disable(webgl.POLYGON_OFFSET_FILL);
    draw(shape.lines, frame, { ...look, kind: KIND.wire });
  };

  const drawBlended = (paint: () => void) => {
    webgl.enable(webgl.BLEND);
    webgl.blendFunc(webgl.ONE, webgl.ONE_MINUS_SRC_ALPHA);
    webgl.depthMask(false);
    webgl.enable(webgl.POLYGON_OFFSET_FILL);
    webgl.polygonOffset(-1, -1);
    paint();
    webgl.disable(webgl.POLYGON_OFFSET_FILL);
    webgl.depthMask(true);
    webgl.disable(webgl.BLEND);
  };

  return { store, storeWire, begin, pour, turn, project, draw, drawWire, drawBlended };
};
