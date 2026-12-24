import { createProgram, CUBE_SIDES, getCube } from "./bug-map-renderer";
import {
  BLOCK_FRAGMENT,
  BLOCK_VERTEX,
  BLUR_FRAGMENT,
  FINISH_FRAGMENT,
  MAX_LIGHTS,
  ROUND_VERTEX,
  SCREEN_VERTEX,
  SKY_FRAGMENT,
} from "./bug-run-shaders";
import { add, cross, scaled, type Vec3 } from "./sandbox-figure";

const MAX_BLOCKS = 6000;
const BLOCK_VALUES = [3, 3, 4, 4, 1];
const BLOCK_SIZE = 15;
const MESH_VALUES = [3, 3, 2];
const MESH_SIZE = 8;
const ROUND_STEPS = 3;
const NEAR = 0.1;
const FAR = 400;
const GLOW_SHRINK = 4;
const MAX_LINES = 1080;
const SKY_AHEAD = 85;

export type Quaternion = [number, number, number, number];
export type Color = [red: number, green: number, blue: number];

export interface Block {
  center: Vec3;
  size: Vec3;
  turn: Quaternion;
  color: Color;
  /** How much the block glows by itself, from 0 to 1. */
  glow: number;
  /** The radius of its corners. Blocks with 0 are drawn as plain boxes. */
  round: number;
}

interface Target {
  texture: WebGLTexture;
  buffer: WebGLFramebuffer;
  width: number;
  height: number;
}

export interface Light {
  spot: Vec3;
  power: number;
}

export interface Shot {
  eye: Vec3;
  target: Vec3;
  above: Vec3;
  /** The angle from the bottom of the picture to the top, in radians. */
  view: number;
  /** How hard the tunnel curves away, across and up. */
  bend: [number, number];
  horizon: Color;
  top: Color;
  accent: Color;
  /** The runner's feet, for its shadow, and how dark that is. */
  shade: Light;
  speed: number;
  punch: number;
  dim: number;
  time: number;
}

const toUnit = (vector: Vec3) =>
  scaled(vector, 1 / Math.max(1e-6, Math.hypot(vector.x, vector.y, vector.z)));
const dot = (first: Vec3, second: Vec3) =>
  first.x * second.x + first.y * second.y + first.z * second.z;

const getAxes = (shot: Shot) => {
  const back = toUnit(add(shot.eye, scaled(shot.target, -1)));
  const right = toUnit(cross(shot.above, back));
  return { back, right, above: cross(back, right) };
};

const getCameraMatrix = (shot: Shot, aspect: number) => {
  const axes = getAxes(shot);
  const back = axes.back;
  const zoom = 1 / Math.tan(shot.view / 2);
  const rows = [
    { axis: axes.right, factor: zoom / aspect },
    { axis: axes.above, factor: zoom },
  ].map((row) => [
    ...[row.axis.x, row.axis.y, row.axis.z].map((value) => value * row.factor),
    -dot(row.axis, shot.eye) * row.factor,
  ]);
  const depth = [back.x, back.y, back.z, -dot(back, shot.eye)];
  const squash = (FAR + NEAR) / (NEAR - FAR);
  rows.push(
    depth.map((value, column) =>
      column === 3 ? value * squash + (2 * FAR * NEAR) / (NEAR - FAR) : value * squash,
    ),
    depth.map((value) => -value),
  );
  return new Float32Array([0, 1, 2, 3].flatMap((column) => rows.map((row) => row[column])));
};

const getRoundCube = () => {
  const half = Array.from({ length: ROUND_STEPS + 1 }, (_step, index) => index / ROUND_STEPS);
  const marks = [
    ...half.toReversed().map((share) => ({ share: -share, sign: -1 })),
    ...half.map((share) => ({ share, sign: 1 })),
  ];
  return CUBE_SIDES.flatMap((side) =>
    marks.slice(1).flatMap((_mark, down) =>
      marks.slice(1).flatMap((_next, across) =>
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
          [1, 1],
          [0, 1],
        ].flatMap((step) => {
          const right = marks[across + step[0]];
          const below = marks[down + step[1]];
          const mix = (first: number, second: number) =>
            side.normal.map(
              (value, axis) => value + side.right[axis] * first + side.down[axis] * second,
            );
          const point = mix(right.share, below.share);
          const length = Math.hypot(...point);
          return [
            ...mix(right.sign, below.sign),
            ...point.map((value) => value / length),
            0.5,
            0.5,
          ];
        }),
      ),
    ),
  );
};

export const createRunRenderer = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("webgl2", { antialias: false, alpha: false });
  if (!context) return;
  const sky = createProgram(context, SCREEN_VERTEX, SKY_FRAGMENT);
  const blur = createProgram(context, SCREEN_VERTEX, BLUR_FRAGMENT);
  const finish = createProgram(context, SCREEN_VERTEX, FINISH_FRAGMENT);
  const lightValues = new Float32Array(MAX_LIGHTS * 4);
  let lightCount = 0;

  const bindValues = (sizes: number[], start: number, divisor: number) => {
    const stride = sizes.reduce((total, size) => total + size, 0) * 4;
    let offset = 0;
    for (const [index, size] of sizes.entries()) {
      context.enableVertexAttribArray(start + index);
      context.vertexAttribPointer(start + index, size, context.FLOAT, false, stride, offset);
      context.vertexAttribDivisor(start + index, divisor);
      offset += size * 4;
    }
  };
  const createBatch = (vertex: string, mesh: number[], isRound: boolean) => {
    const array = context.createVertexArray();
    context.bindVertexArray(array);
    context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
    context.bufferData(context.ARRAY_BUFFER, new Float32Array(mesh), context.STATIC_DRAW);
    bindValues(MESH_VALUES, 0, 0);
    const buffer = context.createBuffer();
    context.bindBuffer(context.ARRAY_BUFFER, buffer);
    context.bufferData(context.ARRAY_BUFFER, MAX_BLOCKS * BLOCK_SIZE * 4, context.DYNAMIC_DRAW);
    bindValues(BLOCK_VALUES, 3, 1);
    return {
      array,
      buffer,
      isRound,
      shader: createProgram(context, vertex, BLOCK_FRAGMENT),
      corners: mesh.length / MESH_SIZE,
      values: new Float32Array(MAX_BLOCKS * BLOCK_SIZE),
      count: 0,
    };
  };
  const boxes = createBatch(BLOCK_VERTEX, getCube(), false);
  const rounds = createBatch(ROUND_VERTEX, getRoundCube(), true);

  const createTarget = (): Target => {
    const texture = context.createTexture();
    context.bindTexture(context.TEXTURE_2D, texture);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    return { texture, buffer: context.createFramebuffer(), width: 0, height: 0 };
  };
  const picture = createTarget();
  const glows = [createTarget(), createTarget()];
  const smoothBuffer = context.createFramebuffer();
  const colors = context.createRenderbuffer();
  const depths = context.createRenderbuffer();
  const samples = Math.min(4, Number(context.getParameter(context.MAX_SAMPLES)));

  const setSize = (target: Target, width: number, height: number) => {
    target.width = width;
    target.height = height;
    context.bindTexture(context.TEXTURE_2D, target.texture);
    context.texImage2D(
      context.TEXTURE_2D,
      0,
      context.RGBA8,
      width,
      height,
      0,
      context.RGBA,
      context.UNSIGNED_BYTE,
      null,
    );
    context.bindFramebuffer(context.FRAMEBUFFER, target.buffer);
    context.framebufferTexture2D(
      context.FRAMEBUFFER,
      context.COLOR_ATTACHMENT0,
      context.TEXTURE_2D,
      target.texture,
      0,
    );
  };

  const resize = () => {
    const ratio = Math.min(devicePixelRatio, 2, MAX_LINES / canvas.clientHeight);
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (picture.width === width && picture.height === height) return;
    canvas.width = width;
    canvas.height = height;
    setSize(picture, width, height);
    for (const glow of glows)
      setSize(glow, Math.ceil(width / GLOW_SHRINK), Math.ceil(height / GLOW_SHRINK));
    context.bindFramebuffer(context.FRAMEBUFFER, smoothBuffer);
    for (const layer of [
      { buffer: colors, format: context.RGBA8, slot: context.COLOR_ATTACHMENT0 },
      { buffer: depths, format: context.DEPTH_COMPONENT24, slot: context.DEPTH_ATTACHMENT },
    ]) {
      context.bindRenderbuffer(context.RENDERBUFFER, layer.buffer);
      context.renderbufferStorageMultisample(
        context.RENDERBUFFER,
        samples,
        layer.format,
        width,
        height,
      );
      context.framebufferRenderbuffer(
        context.FRAMEBUFFER,
        layer.slot,
        context.RENDERBUFFER,
        layer.buffer,
      );
    }
  };

  const drawScreen = (target: Target | null) => {
    context.bindFramebuffer(context.FRAMEBUFFER, target && target.buffer);
    context.viewport(
      0,
      0,
      target ? target.width : canvas.width,
      target ? target.height : canvas.height,
    );
    context.drawArrays(context.TRIANGLES, 0, 6);
  };

  const drawGlow = (
    source: Target,
    output: Target,
    across: number,
    down: number,
    least: number,
  ) => {
    context.bindTexture(context.TEXTURE_2D, source.texture);
    context.uniform2f(blur.locate("stride"), across / output.width, down / output.height);
    context.uniform1f(blur.locate("least"), least);
    drawScreen(output);
  };

  return {
    addBlock: (block: Block) => {
      const batch = block.round > 0 ? rounds : boxes;
      if (batch.count === MAX_BLOCKS) return;
      const values = batch.values;
      const offset = batch.count * BLOCK_SIZE;
      values[offset] = block.center.x;
      values[offset + 1] = block.center.y;
      values[offset + 2] = block.center.z;
      values[offset + 3] = block.size.x;
      values[offset + 4] = block.size.y;
      values[offset + 5] = block.size.z;
      values.set(block.turn, offset + 6);
      values.set(block.color, offset + 10);
      values[offset + 13] = block.glow;
      values[offset + 14] = block.round;
      batch.count++;
    },
    addLight: (light: Light) => {
      if (lightCount === MAX_LIGHTS) return;
      lightValues.set([light.spot.x, light.spot.y, light.spot.z, light.power], lightCount * 4);
      lightCount++;
    },
    draw: (shot: Shot) => {
      resize();
      const aspect = picture.width / picture.height;
      const axes = getAxes(shot);
      const zoom = Math.tan(shot.view / 2);
      const setVector = (place: WebGLUniformLocation | null, vector: Vec3) =>
        context.uniform3f(place, vector.x, vector.y, vector.z);
      context.bindFramebuffer(context.FRAMEBUFFER, smoothBuffer);
      context.viewport(0, 0, picture.width, picture.height);
      context.disable(context.DEPTH_TEST);
      context.clear(context.DEPTH_BUFFER_BIT);
      context.bindVertexArray(boxes.array);
      context.useProgram(sky.program);
      setVector(sky.locate("forward"), scaled(axes.back, -1));
      setVector(sky.locate("across"), scaled(axes.right, zoom * aspect));
      setVector(sky.locate("above"), scaled(axes.above, zoom));
      context.uniform3f(sky.locate("aim"), shot.bend[0] * SKY_AHEAD, shot.bend[1] * SKY_AHEAD, -1);
      context.uniform3f(sky.locate("horizon"), ...shot.horizon);
      context.uniform3f(sky.locate("top"), ...shot.top);
      context.uniform3f(sky.locate("accent"), ...shot.accent);
      context.uniform1f(sky.locate("time"), shot.time);
      context.drawArrays(context.TRIANGLES, 0, 6);

      context.enable(context.DEPTH_TEST);
      const camera = getCameraMatrix(shot, aspect);
      for (const batch of [boxes, rounds]) {
        const locate = batch.shader.locate;
        context.bindVertexArray(batch.array);
        context.bindBuffer(context.ARRAY_BUFFER, batch.buffer);
        context.bufferSubData(context.ARRAY_BUFFER, 0, batch.values, 0, batch.count * BLOCK_SIZE);
        context.useProgram(batch.shader.program);
        context.uniformMatrix4fv(locate("camera"), false, camera);
        setVector(locate("eye"), shot.eye);
        setVector(locate("above"), shot.above);
        context.uniform2f(locate("bend"), ...shot.bend);
        context.uniform3f(locate("horizon"), ...shot.horizon);
        context.uniform3f(locate("top"), ...shot.top);
        context.uniform4fv(locate("lights"), lightValues);
        const shade = shot.shade;
        context.uniform4f(locate("shade"), shade.spot.x, shade.spot.y, shade.spot.z, shade.power);
        context.uniform1f(locate("isRound"), Number(batch.isRound));
        context.drawArraysInstanced(context.TRIANGLES, 0, batch.corners, batch.count);
        batch.count = 0;
      }
      context.bindVertexArray(boxes.array);
      context.bindFramebuffer(context.READ_FRAMEBUFFER, smoothBuffer);
      context.bindFramebuffer(context.DRAW_FRAMEBUFFER, picture.buffer);
      context.blitFramebuffer(
        0,
        0,
        picture.width,
        picture.height,
        0,
        0,
        picture.width,
        picture.height,
        context.COLOR_BUFFER_BIT,
        context.NEAREST,
      );

      context.disable(context.DEPTH_TEST);
      context.useProgram(blur.program);
      drawGlow(picture, glows[0], 1, 0, 0.72);
      drawGlow(glows[0], glows[1], 0, 1, -1);
      drawGlow(glows[1], glows[0], 2.6, 0, -1);
      drawGlow(glows[0], glows[1], 0, 2.6, -1);

      context.useProgram(finish.program);
      context.uniform1i(finish.locate("glow"), 1);
      context.activeTexture(context.TEXTURE1);
      context.bindTexture(context.TEXTURE_2D, glows[1].texture);
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D, picture.texture);
      context.uniform1f(finish.locate("speed"), shot.speed);
      context.uniform1f(finish.locate("punch"), shot.punch);
      context.uniform1f(finish.locate("dim"), shot.dim);
      context.uniform1f(finish.locate("time"), shot.time);
      drawScreen(null);
      lightCount = 0;
      lightValues.fill(0);
    },
  };
};

export type RunRenderer = NonNullable<ReturnType<typeof createRunRenderer>>;
