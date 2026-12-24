export const MAX_LIGHTS = 8;

const BLOCK_INPUTS = `
layout(location = 3) in vec3 center;
layout(location = 4) in vec3 size;
layout(location = 5) in vec4 turn;
layout(location = 6) in vec4 color;
uniform mat4 camera;
uniform vec3 eye;
uniform vec2 bend;
out vec3 surface;
out vec3 facing;
out vec2 spot;
out vec2 span;
out vec4 tone;

vec3 rotate(vec3 value) {
  return value + 2.0 * cross(turn.xyz, cross(turn.xyz, value) + turn.w * value);
}
void settle(vec3 corner, vec3 normal) {
  surface = center + rotate(corner);
  facing = rotate(normal);
  tone = color;
  float ahead = max(0.0, eye.z - surface.z);
  gl_Position = camera * vec4(surface + vec3(bend * ahead * ahead, 0.0), 1.0);
}
`;

export const BLOCK_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec3 corner;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 face;
${BLOCK_INPUTS}
void main() {
  spot = face;
  span = abs(normal.x) > 0.5 ? size.zy : abs(normal.y) > 0.5 ? size.xz : size.xy;
  settle(corner * size, normal);
}`;

export const ROUND_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec3 corner;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 face;
layout(location = 7) in float round;
${BLOCK_INPUTS}
void main() {
  spot = vec2(0.5);
  span = vec2(9.0);
  vec3 radius = min(vec3(round), size * 0.5);
  settle(corner * (size * 0.5 - radius) + normal * radius, normalize(normal / max(radius, vec3(0.001))));
}`;

export const BLOCK_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 eye;
uniform vec3 above;
uniform vec3 horizon;
uniform vec3 top;
uniform vec4 lights[${MAX_LIGHTS}];
uniform vec4 shade;
uniform float isRound;
in vec3 surface;
in vec3 facing;
in vec2 spot;
in vec2 span;
in vec4 tone;
out vec4 color;

void main() {
  vec3 normal = normalize(facing);
  vec3 view = eye - surface;
  float away = length(view);
  view /= away;
  vec2 inset = (0.5 - abs(spot - 0.5)) * span;
  float gap = min(inset.x, inset.y);
  float soft = max(fwidth(gap), 0.0001);
  float rim = (1.0 - smoothstep(0.035, 0.035 + soft * 1.5, gap)) * min(1.0, 0.06 / soft);

  float light = 0.74 + 0.3 * dot(normal, above) + 0.12 * normal.z;
  vec3 base = tone.rgb * light;
  base = mix(base, tone.rgb * light * 1.45 + horizon * 0.08, rim * 0.7);
  base *= 1.0 - 0.16 * (1.0 - smoothstep(0.0, 0.3, gap)) * (1.0 - rim) * (1.0 - isRound);

  vec3 bounce = reflect(-view, normal);
  float toward = max(0.0, dot(bounce, normalize(vec3(0.0, 0.08, -1.0))));
  float graze = pow(1.0 - max(0.0, dot(normal, view)), 3.0);
  base += horizon * pow(toward, 7.0) * (0.1 + 0.5 * graze) * (1.0 - 0.6 * isRound);
  base += mix(top, horizon, 0.6) * graze * 0.45 * isRound;
  base += vec3(1.0) * pow(max(0.0, dot(normalize(view + above), normal)), 42.0) * 0.35 * isRound;

  for (int index = 0; index < ${MAX_LIGHTS}; index++) {
    vec3 toLight = lights[index].xyz - surface;
    float reach = length(toLight);
    base += vec3(1.0, 0.22, 0.16) * lights[index].w * (1.0 - isRound)
      * max(0.0, dot(normal, toLight / max(reach, 0.001))) / (1.0 + 2.6 * reach * reach);
  }
  vec3 below = surface - shade.xyz;
  float drop = -dot(below, above);
  vec3 beside = below + above * drop;
  float blot = (1.0 - smoothstep(0.12, 0.42, length(beside))) * step(-0.2, drop) * (1.0 - smoothstep(0.5, 6.0, drop));
  base *= 1.0 - 0.55 * blot * shade.w * (1.0 - isRound);

  float fog = 1.0 - exp(-pow(away * 0.0165, 2.0));
  vec3 lit = mix(base, horizon, fog * 0.94);
  vec3 hot = mix(tone.rgb, horizon, fog * 0.4);
  color = vec4(mix(lit, hot, tone.a), 1.0);
}`;

export const SCREEN_VERTEX = `#version 300 es
layout(location = 0) in vec3 corner;
out vec2 spot;
void main() {
  spot = corner.xy + 0.5;
  gl_Position = vec4(corner.xy * 2.0, 0.0, 1.0);
}`;

const NOISE = `
float getNoise(vec2 at) {
  return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453);
}
float getSoftNoise(vec2 at) {
  vec2 cell = floor(at);
  vec2 part = fract(at);
  part = part * part * (3.0 - 2.0 * part);
  return mix(
    mix(getNoise(cell), getNoise(cell + vec2(1.0, 0.0)), part.x),
    mix(getNoise(cell + vec2(0.0, 1.0)), getNoise(cell + vec2(1.0, 1.0)), part.x),
    part.y
  );
}
float getCloud(vec2 at) {
  return 0.5 * getSoftNoise(at) + 0.3 * getSoftNoise(at * 2.1 + 7.0) + 0.2 * getSoftNoise(at * 4.3 + 19.0);
}
`;

export const SKY_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 forward;
uniform vec3 across;
uniform vec3 above;
uniform vec3 aim;
uniform vec3 horizon;
uniform vec3 top;
uniform vec3 accent;
uniform float time;
in vec2 spot;
out vec4 color;
${NOISE}
void main() {
  vec2 place = spot * 2.0 - 1.0;
  vec3 look = normalize(forward + across * place.x + above * place.y);
  float near = acos(clamp(dot(look, normalize(aim)), -1.0, 1.0));
  vec2 sheet = look.xy / (1.05 - look.z);
  float cloud = getCloud(sheet * 5.0 + time * 0.02);
  vec3 value = mix(horizon, top, smoothstep(0.02, 1.0, near + (cloud - 0.5) * 0.55));
  value = mix(value, accent, 0.28 * smoothstep(0.55, 0.85, cloud) * smoothstep(0.15, 0.9, near));
  value += vec3(1.0, 0.96, 0.9) * (0.5 * exp(-near * 16.0) + 0.12 * exp(-near * 4.0));
  vec2 grid = sheet * 90.0;
  float star = getNoise(floor(grid));
  float size = length(fract(grid) - 0.5);
  value += vec3(1.0) * step(0.985, star) * smoothstep(0.28, 0.0, size) * smoothstep(0.25, 0.8, near) * (0.5 + 0.5 * sin(time * 2.0 + star * 900.0));
  color = vec4(value, 1.0);
}`;

export const BLUR_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform vec2 stride;
uniform float least;
in vec2 spot;
out vec4 color;
void main() {
  vec3 total = vec3(0.0);
  float weight = 0.0;
  for (int index = -5; index <= 5; index++) {
    float share = exp(-float(index * index) / 9.0);
    vec3 value = texture(picture, spot + stride * float(index)).rgb;
    float peak = max(value.r, max(value.g, value.b));
    total += value * smoothstep(least, least + 0.3, peak) * share;
    weight += share;
  }
  color = vec4(total / weight, 1.0);
}`;

export const FINISH_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform sampler2D glow;
uniform float speed;
uniform float punch;
uniform float dim;
uniform float time;
in vec2 spot;
out vec4 color;
${NOISE}
void main() {
  vec2 middle = spot - 0.5;
  float edge = dot(middle, middle);
  float jitter = getNoise(gl_FragCoord.xy + fract(time) * 61.0);
  vec2 split = middle * edge * (0.004 + 0.035 * punch + 0.012 * speed);
  vec3 total = vec3(0.0);
  for (int index = 0; index < 8; index++) {
    vec2 at = spot - middle * edge * speed * 0.32 * (float(index) + jitter) / 8.0;
    total.r += texture(picture, at - split).r;
    total.g += texture(picture, at).g;
    total.b += texture(picture, at + split).b;
  }
  vec3 value = total / 8.0;
  value += texture(glow, spot).rgb * 0.42;
  float gray = dot(value, vec3(0.3, 0.59, 0.11));
  value = max(vec3(0.0), mix(vec3(gray), value, 1.12));
  value = mix(value, value * value * (3.0 - 2.0 * value), step(max(value.r, max(value.g, value.b)), 1.0) * 0.25);
  value *= 1.0 - smoothstep(0.3, 0.95, sqrt(edge)) * 0.45;
  value += (jitter - 0.5) * 0.012;
  color = vec4(value * dim, 1.0);
}`;
