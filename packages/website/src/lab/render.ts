import { cross, type Frame, type Shape, type Vec3 } from "@/lib/sandbox-figure";

export const KIND = { ground: 0, slab: 1, tile: 2, wall: 3, shell: 4, head: 5, heart: 6, glow: 7 };

export const TILE_COUNT = 49;
export const MOST_WALLS = 24;
const MAX_PIXEL_RATIO = 2;
const NEAR = 0.12;
const FAR = 60;

const VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
uniform mat4 uViewProjection;
uniform mat4 uModel;
uniform mat3 uNormals;
uniform int uKind;
uniform vec4 uTiles[${TILE_COUNT}];
out vec3 vNormal;
out vec3 vLocal;
out vec3 vWorld;
void main() {
  vLocal = position;
  vNormal = normalize(uNormals * normal);
  vec4 world = uModel * vec4(position, 1.0);
  if (uKind == ${KIND.tile}) {
    ivec2 square = ivec2(floor(position.xz + 3.5));
    world.y += uTiles[square.y * 7 + square.x].w;
  }
  vWorld = world.xyz;
  gl_Position = uViewProjection * world;
}`;

const FRAGMENT = `#version 300 es
precision highp int;
precision highp float;
in vec3 vNormal;
in vec3 vLocal;
in vec3 vWorld;
uniform int uKind;
uniform vec4 uTiles[${TILE_COUNT}];
uniform vec2 uWalls[${MOST_WALLS}];
uniform int uWallCount;
uniform float uWallHeight;
uniform vec3 uCamera;
uniform vec2 uSize;
uniform vec3 uRobot;
uniform vec4 uHeart;
uniform vec3 uSpill;
uniform vec3 uTone;
uniform float uCheer;
out vec4 fragment;

const vec3 KEY = normalize(vec3(-0.5, 1.0, 0.28));
const vec3 KEY_TONE = vec3(1.0, 0.96, 0.9);
const vec3 HEART = vec3(1.0, 0.035, 0.075);
const float ROBOT = 0.37;

float inside(float distance) {
  return clamp(0.5 - distance / max(fwidth(distance), 1e-5), 0.0, 1.0);
}

float rounded(vec2 point, vec2 half_size, float corner) {
  vec2 past = abs(point) - half_size + corner;
  return min(max(past.x, past.y), 0.0) + length(max(past, 0.0)) - corner;
}

float square(vec2 point, float half_size) {
  return rounded(point, vec2(half_size), 0.0);
}

vec3 getTile(vec2 at) {
  ivec2 cell = ivec2(clamp(floor(at + 3.5), 0.0, 6.0));
  return uTiles[cell.y * 7 + cell.x].rgb;
}

vec3 studio(vec3 way) {
  vec3 room = mix(vec3(0.004, 0.005, 0.007), vec3(0.022, 0.025, 0.032), smoothstep(-0.2, 1.0, way.y));
  if (way.y <= 0.02) return room;
  vec2 at = way.xz / way.y;
  float lamp = smoothstep(0.26, -0.16, rounded(at - vec2(-0.52, -0.52), vec2(0.26, 0.2), 0.14));
  float strip = smoothstep(0.2, -0.08, rounded(at - vec2(0.56, -0.62), vec2(0.07, 0.24), 0.07));
  return room + KEY_TONE * (1.15 * lamp * lamp + 0.8 * strip * strip);
}

float getWall(vec3 from, vec3 way, vec2 wall) {
  vec3 pace = 1.0 / way;
  vec3 start = -(from - vec3(wall.x, uWallHeight * 0.5, wall.y)) * pace;
  vec3 reach = abs(pace) * vec3(0.48, uWallHeight * 0.5, 0.48);
  vec3 enter = start - reach;
  vec3 leave = start + reach;
  float near = max(max(enter.x, enter.y), enter.z);
  return near < min(min(leave.x, leave.y), leave.z) && near > 0.001 ? near : 1e9;
}

float getBall(vec3 from, vec3 way, vec3 center, float radius) {
  vec3 gap = from - center;
  float along = dot(gap, way);
  float left = along * along - dot(gap, gap) + radius * radius;
  float near = -along - sqrt(max(left, 0.0));
  return left > 0.0 && near > 0.001 ? near : 1e9;
}

vec3 mirror(vec3 from, vec3 way) {
  float near = 1e9;
  vec3 seen = studio(way);
  if (way.y < -0.01) {
    float reach = -from.y / way.y;
    vec2 at = from.xz + way.xz * reach;
    seen = uSpill * 0.25;
    if (reach > 0.0 && square(at, 3.5) < 0.0) {
      near = reach;
      seen = getTile(at) + 0.006;
    }
  }
  for (int index = 0; index < uWallCount; index++) {
    float reach = getWall(from, way, uWalls[index]);
    if (reach >= near) continue;
    near = reach;
    vec3 at = from + way * reach;
    vec3 gap = uHeart.xyz - at;
    seen = vec3(0.016) + HEART * uHeart.w * 0.05 / (0.2 + dot(gap, gap));
  }
  float robot = getBall(from, way, uRobot, ROBOT);
  if (robot < near) {
    near = robot;
    seen = vec3(0.42) * (0.35 + 0.65 * max(0.0, dot(normalize(from + way * robot - uRobot), KEY)));
  }
  if (uHeart.w > 0.0 && getBall(from, way, uHeart.xyz, 0.27) < near) seen = HEART * uHeart.w * 0.9;
  return seen;
}

float getLight(vec3 at) {
  float light = 1.0;
  vec2 way = -KEY.xz / KEY.y;
  float drop = uWallHeight - at.y;
  if (drop > 0.02) {
    vec2 sweep = way * drop;
    for (int index = 0; index < uWallCount; index++) {
      vec2 gap = at.xz - uWalls[index];
      float along = clamp(dot(gap, sweep) / dot(sweep, sweep), 0.0, 1.0);
      float soft = 0.03 + 0.2 * along;
      light = min(light, smoothstep(-soft, soft, square(gap - sweep * along, 0.48)));
    }
  }
  float lift = uRobot.y - at.y;
  if (lift > 0.1) {
    vec2 gap = at.xz - uRobot.xz - way * lift;
    light *= mix(0.15, 1.0, smoothstep(ROBOT * 0.45, ROBOT * 1.35, length(gap)));
  }
  return light;
}

float getOpenness(vec3 at) {
  float open = 1.0;
  float low = clamp(1.0 - at.y / uWallHeight, 0.0, 1.0);
  for (int index = 0; index < uWallCount; index++) {
    float gap = max(square(at.xz - uWalls[index], 0.48), 0.0);
    open *= 1.0 - 0.5 * low * exp(-gap * 5.0);
  }
  vec3 gap = at - uRobot;
  return open * (1.0 - 0.75 * exp(-dot(gap.xz, gap.xz) * 7.0) * smoothstep(0.9, 0.2, abs(gap.y)));
}

vec3 getHeartLight(vec3 at, vec3 normal) {
  if (uHeart.w <= 0.0) return vec3(0.0);
  vec3 gap = uHeart.xyz - at;
  float reach = length(gap);
  vec3 way = gap / reach;
  for (int index = 0; index < uWallCount; index++)
    if (getWall(at + normal * 0.02, way, uWalls[index]) < reach) return vec3(0.0);
  return HEART * uHeart.w * max(0.0, 0.25 + 0.75 * dot(normal, way)) * 0.5 / (0.12 + reach * reach);
}

vec3 finish(vec3 light) {
  vec2 at = gl_FragCoord.xy / uSize - 0.5;
  vec3 color = light * 1.15 * (1.0 - 0.75 * dot(at, at));
  color = clamp((color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14), 0.0, 1.0);
  color = pow(color, vec3(1.0 / 2.2));
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  return color + (grain - 0.5) / 255.0;
}

void main() {
  if (uKind == ${KIND.glow}) {
    float away = max(0.0, 1.0 - length(vLocal.xy));
    fragment = vec4(uTone * away * away * away, 0.0);
    return;
  }
  vec3 normal = normalize(vNormal);
  vec3 seen = normalize(uCamera - vWorld);
  vec3 way = reflect(-seen, normal);
  float rim = pow(1.0 - max(dot(normal, seen), 0.0), 5.0);
  float key = max(dot(normal, KEY), 0.0);
  vec3 color = vec3(0.0);

  if (uKind == ${KIND.ground}) {
    float gap = max(rounded(vWorld.xz - vec2(0.0, 0.12), vec2(3.7), 0.3), 0.0);
    vec2 border = min(gl_FragCoord.xy, uSize - gl_FragCoord.xy) / uSize;
    float fade = smoothstep(0.0, 0.07, min(border.x, border.y));
    vec3 spill = finish(uSpill * 0.8 * exp(-gap * 4.0)) * fade;
    fragment = vec4(spill, max(0.45 * exp(-gap * 3.4) * fade, max(max(spill.r, spill.g), spill.b)));
    return;
  } else if (uKind == ${KIND.slab}) {
    float light = getLight(vWorld);
    color = vec3(0.034, 0.036, 0.041) * (0.2 + 0.9 * key * light) * getOpenness(vWorld);
    color += getTile(vWorld.xz) * 0.07 * step(square(vWorld.xz, 3.5), 0.0);
    color += mirror(vWorld + normal * 0.01, way) * (0.62 + 0.38 * rim);
    color += getHeartLight(vWorld, normal) * 0.2;
  } else if (uKind == ${KIND.tile}) {
    vec3 tone = getTile(vLocal.xz);
    float light = getLight(vWorld);
    float open = getOpenness(vWorld);
    vec2 cell = fract(vLocal.xz + 0.5) - 0.5;
    float middle = 1.0 - 0.9 * dot(cell, cell);
    color = tone * middle * mix(0.42, 1.0, light * open) * mix(0.55, 1.0, max(normal.y, 0.0));
    color += vec3(0.011, 0.012, 0.0145) * (0.2 + 0.8 * key * light) * open;
    color += mirror(vWorld + normal * 0.01, way) * (0.14 + 0.86 * rim) * mix(0.5, 1.0, open) * mix(0.25, 1.0, smoothstep(0.7, 1.0, normal.y));
    color += getHeartLight(vWorld, normal) * 0.42;
  } else if (uKind == ${KIND.wall}) {
    float light = getLight(vWorld + normal * 0.06);
    float low = clamp(vWorld.y / uWallHeight, 0.0, 1.0);
    color = vec3(0.044, 0.046, 0.051) * (0.16 + 0.95 * key * light) * mix(0.55, 1.0, low);
    color += mirror(vWorld + normal * 0.01, way) * (0.07 + 0.6 * rim + 0.16 * (1.0 - abs(normal.y)));
    color += getHeartLight(vWorld, normal) * 0.3;
    vec3 rise = abs(normal);
    color += vec3(0.07) * smoothstep(0.85, 0.6, max(max(rise.x, rise.y), rise.z)) * (0.25 + key);
  } else if (uKind == ${KIND.shell} || uKind == ${KIND.head}) {
    vec3 glow = getTile(uRobot.xz);
    float wrap = clamp(0.35 + 0.65 * dot(normal, KEY), 0.0, 1.0);
    color = vec3(0.66, 0.655, 0.635) * (0.09 + 0.1 * normal.y + 0.92 * wrap * wrap);
    color += vec3(0.6) * glow * max(0.0, 0.25 - 0.75 * normal.y);
    color += getHeartLight(vWorld, normal) * 0.4;
    color += mirror(vWorld + normal * 0.02, way) * (0.07 + 0.7 * rim);
    if (uKind == ${KIND.head}) {
      vec2 face = vLocal.xy - vec2(0.0, 0.1);
      float front = step(0.0, vLocal.z);
      float bezel = front * inside(rounded(face, vec2(0.7, 0.4), 0.3));
      float visor = front * inside(rounded(face, vec2(0.64, 0.34), 0.25));
      vec2 eye = vec2(abs(face.x) - 0.25, face.y);
      float tall = 0.19 * (1.0 - 0.45 * uCheer);
      float shape = rounded(eye, vec2(0.095, tall), 0.095);
      float outward = eye.x / 0.095;
      shape = max(shape, mix(-tall - 0.1, tall - 0.06 - 1.1 * outward * outward * tall, uCheer) - eye.y);
      vec3 screen = vec3(0.004, 0.005, 0.007) + mirror(vWorld + normal * 0.02, way) * 0.12;
      screen += vec3(0.05, 0.16, 0.3) * (1.0 - smoothstep(0.0, 0.16, shape));
      screen = mix(screen, vec3(0.95, 1.15, 1.4), inside(shape));
      color = mix(color, color * 0.35, bezel);
      color = mix(color, screen, visor);
    }
  } else {
    vec3 toward = dot(normal, seen) < 0.0 ? -normal : normal;
    float edge = 1.0 - max(dot(toward, seen), 0.0);
    vec3 bent = refract(-seen, toward, 0.7);
    float core = smoothstep(0.9, 0.0, edge);
    color = mix(vec3(0.3, 0.001, 0.01), vec3(0.72, 0.006, 0.03), core) * (0.7 + 0.3 * toward.y);
    color += vec3(1.2, 0.06, 0.1) * pow(max(dot(bent, -KEY), 0.0), 7.0) * 0.7;
    color += vec3(1.0, 0.05, 0.1) * pow(edge, 2.0) * 1.1;
    color += studio(reflect(-seen, toward)) * (0.35 + 0.65 * pow(edge, 4.0)) * 1.6;
    color += vec3(1.6) * smoothstep(0.965, 0.99, dot(reflect(-seen, toward), normalize(vec3(-0.45, 1.0, 0.1))));
  }
  fragment = vec4(finish(color), 1.0);
}`;

interface Mesh {
  readonly vertexArray: WebGLVertexArrayObject;
  readonly count: number;
}

export interface Look {
  readonly kind: number;
  readonly tone?: number[];
  readonly cheer?: number;
}

export interface Camera {
  readonly eye: Vec3;
  readonly target: Vec3;
  /** Half the height that shows at the target. */
  readonly reach: number;
}

export interface Lighting {
  /** Each square's colour and lift, row by row. */
  readonly tiles: Float32Array;
  readonly walls: Float32Array;
  readonly wallHeight: number;
  readonly robot: Vec3;
  readonly heart: Vec3;
  readonly heartPower: number;
  readonly spill: number[];
}

export const getCameraAxes = (camera: Camera) => {
  const away = {
    x: camera.eye.x - camera.target.x,
    y: camera.eye.y - camera.target.y,
    z: camera.eye.z - camera.target.z,
  };
  const distance = Math.hypot(away.x, away.y, away.z);
  const back = { x: away.x / distance, y: away.y / distance, z: away.z / distance };
  const side = cross({ x: 0, y: 1, z: 0 }, back);
  const width = Math.hypot(side.x, side.y, side.z);
  const right = { x: side.x / width, y: side.y / width, z: side.z / width };
  return { right, up: cross(back, right), back, distance };
};

const getDot = (first: Vec3, second: Vec3) =>
  first.x * second.x + first.y * second.y + first.z * second.z;

export const project = (camera: Camera, aspect: number, point: Vec3) => {
  const axes = getCameraAxes(camera);
  const gap = {
    x: point.x - camera.eye.x,
    y: point.y - camera.eye.y,
    z: point.z - camera.eye.z,
  };
  const scale = axes.distance / (-getDot(axes.back, gap) * camera.reach);
  return {
    x: 0.5 + (0.5 * getDot(axes.right, gap) * scale) / aspect,
    y: 0.5 - 0.5 * getDot(axes.up, gap) * scale,
  };
};

const getViewProjection = (camera: Camera, aspect: number) => {
  const axes = getCameraAxes(camera);
  const tall = axes.distance / camera.reach;
  const wide = tall / aspect;
  const depth = (FAR + NEAR) / (NEAR - FAR);
  const shift = (2 * FAR * NEAR) / (NEAR - FAR);
  const columns = (["x", "y", "z"] as const).flatMap((axis) => [
    wide * axes.right[axis],
    tall * axes.up[axis],
    depth * axes.back[axis],
    -axes.back[axis],
  ]);
  const away = getDot(axes.back, camera.eye);
  return new Float32Array([
    ...columns,
    -wide * getDot(axes.right, camera.eye),
    -tall * getDot(axes.up, camera.eye),
    shift - depth * away,
    away,
  ]);
};

export const createRenderer = (canvas: HTMLCanvasElement) => {
  const webgl = canvas.getContext("webgl2", { antialias: true, alpha: true });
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
    tiles: webgl.getUniformLocation(program, "uTiles"),
    walls: webgl.getUniformLocation(program, "uWalls"),
    wallCount: webgl.getUniformLocation(program, "uWallCount"),
    wallHeight: webgl.getUniformLocation(program, "uWallHeight"),
    camera: webgl.getUniformLocation(program, "uCamera"),
    size: webgl.getUniformLocation(program, "uSize"),
    robot: webgl.getUniformLocation(program, "uRobot"),
    heart: webgl.getUniformLocation(program, "uHeart"),
    spill: webgl.getUniformLocation(program, "uSpill"),
    tone: webgl.getUniformLocation(program, "uTone"),
    cheer: webgl.getUniformLocation(program, "uCheer"),
  };

  const store = (shape: Shape): Mesh => {
    const vertexArray = webgl.createVertexArray();
    webgl.bindVertexArray(vertexArray);
    for (const [location, values] of [shape.positions, shape.normals].entries()) {
      webgl.bindBuffer(webgl.ARRAY_BUFFER, webgl.createBuffer());
      webgl.bufferData(webgl.ARRAY_BUFFER, new Float32Array(values), webgl.STATIC_DRAW);
      webgl.enableVertexAttribArray(location);
      webgl.vertexAttribPointer(location, 3, webgl.FLOAT, false, 0, 0);
    }
    webgl.bindBuffer(webgl.ELEMENT_ARRAY_BUFFER, webgl.createBuffer());
    webgl.bufferData(webgl.ELEMENT_ARRAY_BUFFER, new Uint16Array(shape.indices), webgl.STATIC_DRAW);
    return { vertexArray, count: shape.indices.length };
  };

  const begin = (camera: Camera, lighting: Lighting) => {
    const ratio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    webgl.viewport(0, 0, width, height);
    webgl.clear(webgl.COLOR_BUFFER_BIT | webgl.DEPTH_BUFFER_BIT);
    const aspect = width / Math.max(height, 1);
    webgl.uniformMatrix4fv(uniforms.viewProjection, false, getViewProjection(camera, aspect));
    webgl.uniform3f(uniforms.camera, camera.eye.x, camera.eye.y, camera.eye.z);
    webgl.uniform2f(uniforms.size, width, height);
    webgl.uniform4fv(uniforms.tiles, lighting.tiles);
    if (lighting.walls.length > 0) webgl.uniform2fv(uniforms.walls, lighting.walls);
    webgl.uniform1i(uniforms.wallCount, lighting.walls.length / 2);
    webgl.uniform1f(uniforms.wallHeight, lighting.wallHeight);
    webgl.uniform3f(uniforms.robot, lighting.robot.x, lighting.robot.y, lighting.robot.z);
    webgl.uniform4f(
      uniforms.heart,
      lighting.heart.x,
      lighting.heart.y,
      lighting.heart.z,
      lighting.heartPower,
    );
    webgl.uniform3fv(uniforms.spill, lighting.spill);
    return aspect;
  };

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
    webgl.uniform1i(uniforms.kind, look.kind);
    webgl.uniform3fv(uniforms.tone, look.tone ?? [0, 0, 0]);
    webgl.uniform1f(uniforms.cheer, look.cheer ?? 0);
    webgl.bindVertexArray(mesh.vertexArray);
    webgl.drawElements(webgl.TRIANGLES, mesh.count, webgl.UNSIGNED_SHORT, 0);
  };

  const drawGlow = (paint: () => void) => {
    webgl.enable(webgl.BLEND);
    webgl.blendFunc(webgl.ONE, webgl.ONE);
    webgl.depthMask(false);
    paint();
    webgl.depthMask(true);
    webgl.disable(webgl.BLEND);
  };

  return { store, begin, draw, drawGlow };
};
