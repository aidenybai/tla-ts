const COMMON = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 view;
uniform vec4 turn;
uniform vec3 frame;
uniform float ignition;
uniform vec4 ripple;
uniform vec4 head;
uniform float dark;
uniform vec2 gather;

vec3 rotate(vec3 spot) {
  float away = spot.z * turn.x - spot.x * turn.y;
  return vec3(
    spot.x * turn.x + spot.z * turn.y,
    spot.y * turn.z - away * turn.w,
    spot.y * turn.w + away * turn.z
  );
}
vec3 place(vec3 spot) {
  vec3 seen = rotate(spot);
  float near = 1.0 / (1.0 - seen.z * 0.5);
  return vec3(frame.z + seen.x * near * frame.x, frame.y + seen.y * near * frame.x, seen.z);
}
vec3 placeInCount(vec3 spot) {
  vec3 seen = rotate(spot);
  float near = 1.0 / (1.0 - seen.z * 0.5);
  return vec3(view * 0.5 + seen.xy * near * frame.x, seen.z);
}
float getGather(float seed) {
  float share = clamp(gather.x * 1.5 - 0.5 * seed, 0.0, 1.0);
  return share * share * (3.0 - 2.0 * share);
}
vec4 toClip(vec3 spot) {
  return vec4(spot.x / view.x * 2.0 - 1.0, 1.0 - spot.y / view.y * 2.0, -spot.z * 0.6, 1.0);
}
float getFire(float reach) {
  return smoothstep(0.0, 0.12, ignition - reach);
}
float getFlash(float reach) {
  float gap = ignition - reach;
  return gap < 0.0 ? 0.0 : exp(-gap * 4.0);
}
float getRipple(vec3 spot) {
  float gap = distance(spot, ripple.xyz) - ripple.w * 0.55;
  return exp(-gap * gap * 420.0) * exp(-ripple.w * 2.4) * head.w;
}
float getShine(vec3 spot) {
  float reach = distance(spot, head.xyz);
  return head.w / (1.0 + 260.0 * reach * reach);
}
`;

export const CUBE_VERTEX = /* glsl */ `${COMMON}
uniform vec3 origin;
uniform float size;
layout(location = 0) in vec3 corner;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 face;
layout(location = 3) in vec4 bug;
layout(location = 4) in vec2 state;
layout(location = 5) in vec3 counted;
out vec3 facing;
out vec2 spot;
out float heat;
out float shine;
out float depth;

const mat3 TIP = mat3(0.78, 0.36, -0.51, 0.0, 0.82, 0.57, 0.62, -0.45, 0.64);

void main() {
  float reach = distance(bug.xyz, origin);
  float fire = getFire(reach);
  float flash = getFlash(reach) * fire * step(ignition, 3.0) + getRipple(bug.xyz);
  heat = state.x * (fire * (0.62 + 0.38 * bug.w) + flash);
  shine = getShine(bug.xyz);
  float wide = size * (0.7 + 0.6 * bug.w) * state.y * (1.0 + 0.45 * flash * state.x);
  float gathered = getGather(bug.w);
  heat = mix(heat, 1.08, gathered);
  mat3 tip = mat3(mix(TIP[0], vec3(1.0, 0.0, 0.0), gathered), mix(TIP[1], vec3(0.0, 1.0, 0.0), gathered), mix(TIP[2], vec3(0.0, 0.0, 1.0), gathered));
  vec3 seen = mix(
    place(bug.xyz + tip * corner * wide),
    placeInCount(counted + tip * corner * gather.y),
    gathered
  );
  facing = rotate(tip * normal);
  spot = face;
  depth = seen.z + 0.6 * gathered;
  gl_Position = toClip(seen);
}
`;

export const CUBE_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
uniform vec3 paper;
uniform float dark;
uniform float dim;
in vec3 facing;
in vec2 spot;
in float heat;
in float shine;
in float depth;
out vec4 color;

void main() {
  float key = 0.2 + 0.8 * max(0.0, dot(normalize(facing), normalize(vec3(-0.35, -0.85, 0.5))));
  float edge = max(abs(spot.x - 0.5), abs(spot.y - 0.5)) * 2.0;
  float line = smoothstep(0.82 - fwidth(edge), 1.0, edge);
  float near = clamp(0.6 + depth * 0.65, 0.0, 1.0);

  vec3 cold = mix(mix(vec3(0.72), vec3(0.86), key), mix(vec3(0.13), vec3(0.27), key) + line * 0.1, dark);
  vec3 face = mix(vec3(0.5, 0.07, 0.06), vec3(0.9, 0.22, 0.18), key);
  vec3 hot = mix(face, mix(vec3(0.62, 0.08, 0.07), vec3(1.0, 0.45, 0.38), dark), line * 0.65);
  hot += vec3(1.0, 0.55, 0.4) * max(0.0, heat - 1.0) * (0.3 + 0.5 * line);
  vec3 lit = mix(cold, hot, clamp(heat * 1.6, 0.0, 1.0));
  lit += vec3(1.0, 0.2, 0.15) * shine * 0.5 * dark;
  float strength = mix(0.22, 1.0, near) * mix(dim, 1.0, smoothstep(0.95, 1.1, heat));
  color = vec4(mix(paper, lit, strength), 1.0);
}
`;

export const LINK_VERTEX = /* glsl */ `${COMMON}
uniform vec3 origin;
uniform float width;
layout(location = 0) in vec2 corner;
layout(location = 1) in vec3 start;
layout(location = 2) in vec3 end;
layout(location = 3) in vec2 state;
out float across;
out float glow;
out float lit;
out float focus;

void main() {
  vec3 from = place(start);
  vec3 to = place(end);
  vec2 along = normalize(to.xy - from.xy + vec2(1e-4));
  vec3 middle = mix(start, end, corner.x);
  vec3 seen = mix(from, to, corner.x);
  float reach = distance(middle, origin);
  focus = state.y;
  seen.xy += vec2(-along.y, along.x) * corner.y * (width + focus);
  across = corner.y;
  lit = state.x * getFire(reach);
  glow = getShine(middle) + getRipple(middle) + getFlash(reach) * lit * step(ignition, 3.0);
  glow = (glow * state.x + clamp(0.3 + seen.z * 0.3, 0.06, 0.6)) * max(0.0, 1.0 - gather.x * 4.0);
  gl_Position = toClip(seen + vec3(0.0, 0.0, -0.004));
}
`;

export const LINK_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
uniform float dark;
uniform float dim;
in float across;
in float glow;
in float lit;
in float focus;
out vec4 color;

void main() {
  vec3 ink = mix(vec3(0.5), mix(vec3(0.82, 0.16, 0.13), vec3(0.95, 0.28, 0.23), dark), lit);
  float alpha = (1.0 - smoothstep(0.4, 1.0, abs(across))) * clamp(glow * mix(0.35, 1.0, lit) * dim + focus, 0.0, 1.0);
  color = vec4(ink * alpha, alpha);
}
`;

export const TRAIL_VERTEX = /* glsl */ `${COMMON}
layout(location = 0) in vec2 corner;
layout(location = 1) in vec3 start;
layout(location = 2) in vec3 end;
layout(location = 3) in float behind;
out float across;
out float glow;

void main() {
  vec3 from = place(start);
  vec3 to = place(end);
  vec2 along = normalize(to.xy - from.xy + vec2(1e-4));
  vec3 seen = mix(from, to, corner.x);
  glow = head.w * exp(-behind * 3.2);
  seen.xy += vec2(-along.y, along.x) * corner.y * (1.0 + 1.8 * glow);
  across = corner.y;
  gl_Position = toClip(seen);
}
`;

export const TRAIL_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
uniform float dark;
in float across;
in float glow;
out vec4 color;

void main() {
  float alpha = (1.0 - smoothstep(0.2, 1.0, abs(across))) * glow;
  color = vec4(vec3(1.0, 0.3, 0.22) * alpha, alpha * mix(1.0, 0.4, dark));
}
`;

export const GLOW_VERTEX = /* glsl */ `${COMMON}
uniform vec3 origin;
uniform float size;
uniform float isComet;
layout(location = 0) in vec2 corner;
layout(location = 1) in vec4 bug;
layout(location = 2) in vec2 state;
layout(location = 3) in vec3 counted;
out vec2 spot;
out float strength;

void main() {
  vec3 center = isComet > 0.5 ? head.xyz : bug.xyz;
  float gathered = isComet > 0.5 ? 0.0 : getGather(bug.w);
  vec3 seen = mix(place(center), placeInCount(counted), gathered);
  float reach = distance(center, origin);
  float flash = getFlash(reach) * getFire(reach) * step(ignition, 3.0) + getRipple(center);
  strength = isComet > 0.5 ? head.w : state.x * (0.1 * getFire(reach) + 0.55 * flash);
  float wide = isComet > 0.5 ? 58.0 : mix(size * (2.2 + 2.0 * flash) * state.y, gather.y * 3.4, gathered) * frame.x;
  spot = corner;
  gl_Position = strength < 0.01 ? vec4(2.0) : toClip(vec3(seen.xy + corner * wide, seen.z));
}
`;

export const GLOW_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
uniform float dark;
uniform float dim;
uniform float isComet;
in vec2 spot;
in float strength;
out vec4 color;

void main() {
  float away = length(spot);
  float glow = pow(max(0.0, 1.0 - away), 2.6) * strength * dim;
  float core = isComet * smoothstep(0.085, 0.03, away) * strength;
  vec3 light = vec3(1.0, 0.2, 0.15) * glow * 0.8;
  float alpha = glow * mix(0.55, 0.0, dark);
  vec3 center = mix(vec3(0.9, 0.12, 0.1), vec3(1.0, 0.86, 0.78), dark);
  color = vec4(mix(mix(light * 0.6, light, dark), center, core), max(alpha, core));
}
`;
