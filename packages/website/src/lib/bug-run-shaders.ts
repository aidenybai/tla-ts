export const MAX_LIGHTS = 10;

export const BLOCK_VERTEX = `#version 300 es
precision highp float;
uniform mat4 camera;
layout(location = 0) in vec3 corner;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 face;
layout(location = 3) in vec3 center;
layout(location = 4) in vec3 size;
layout(location = 5) in vec4 turn;
layout(location = 6) in vec4 color;
out vec3 surface;
out vec3 facing;
out vec2 spot;
out vec2 span;
out vec4 tone;

vec3 rotate(vec3 value) {
  return value + 2.0 * cross(turn.xyz, cross(turn.xyz, value) + turn.w * value);
}

void main() {
  surface = center + rotate(corner * size);
  facing = rotate(normal);
  spot = face;
  span = abs(normal.x) > 0.5 ? size.zy : abs(normal.y) > 0.5 ? size.xz : size.xy;
  tone = color;
  gl_Position = camera * vec4(surface, 1.0);
}`;

export const BLOCK_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 eye;
uniform vec4 lights[${MAX_LIGHTS}];
uniform float haze;
in vec3 surface;
in vec3 facing;
in vec2 spot;
in vec2 span;
in vec4 tone;
out vec4 color;

void main() {
  vec3 normal = normalize(facing);
  float away = distance(eye, surface);
  float key = 0.3 + 0.45 * max(0.0, dot(normal, normalize(vec3(-0.35, 0.9, 0.45))));
  vec2 inset = (0.5 - abs(spot - 0.5)) * span;
  float gap = min(inset.x, inset.y);
  float soft = fwidth(gap);
  float line = 1.0 - smoothstep(0.022, 0.022 + soft * 1.5, gap);
  line *= min(1.0, 0.05 / max(soft, 0.0001));
  float fog = exp(-away * haze);

  vec3 glass = tone.rgb * (key + line * 0.55) * fog;
  for (int index = 0; index < ${MAX_LIGHTS}; index++) {
    vec3 toLight = lights[index].xyz - surface;
    float reach = length(toLight);
    float shine = (0.25 + max(0.0, dot(normal, toLight / max(reach, 0.001)))) / (1.0 + 1.3 * reach * reach);
    glass += vec3(1.0, 0.13, 0.11) * lights[index].w * shine * (0.55 + 0.6 * line);
  }
  vec3 hot = tone.rgb * (0.55 + key * 0.75 + line * 0.35) * mix(1.0, fog, 0.65);
  color = vec4(mix(glass, hot, tone.a), 1.0);
}`;

export const SCREEN_VERTEX = `#version 300 es
layout(location = 0) in vec3 corner;
out vec2 spot;
void main() {
  spot = corner.xy + 0.5;
  gl_Position = vec4(corner.xy * 2.0, 0.0, 1.0);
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
    total += value * smoothstep(least, least + 0.35, peak + 0.0001) * share;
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

float getNoise(vec2 at) {
  return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec2 middle = spot - 0.5;
  float edge = dot(middle, middle);
  float jitter = getNoise(gl_FragCoord.xy + fract(time) * 61.0);
  vec2 split = middle * edge * (0.006 + 0.03 * punch);
  vec3 total = vec3(0.0);
  for (int index = 0; index < 8; index++) {
    vec2 at = spot - middle * edge * speed * 0.14 * (float(index) + jitter) / 8.0;
    total.r += texture(picture, at - split).r;
    total.g += texture(picture, at).g;
    total.b += texture(picture, at + split).b;
  }
  vec3 value = total / 8.0 + texture(glow, spot).rgb * 1.1;
  value += vec3(1.0, 0.13, 0.11) * punch * edge * 0.5;
  value = 1.0 - exp(-value * 1.35);
  value *= 1.0 - smoothstep(0.35, 0.9, sqrt(edge)) * 0.65;
  value += (jitter - 0.5) * 0.02;
  color = vec4(value * dim + vec3(0.016, 0.016, 0.018), 1.0);
}`;
