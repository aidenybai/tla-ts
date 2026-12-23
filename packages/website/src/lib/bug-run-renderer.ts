import { createProgram, getCube } from "./bug-map-renderer";
import {
  BLOCK_FRAGMENT,
  BLOCK_VERTEX,
  BLUR_FRAGMENT,
  FINISH_FRAGMENT,
  MAX_LIGHTS,
  SCREEN_VERTEX,
} from "./bug-run-shaders";
import { add, cross, scaled, type Vec3 } from "./sandbox-figure";

const MAX_BLOCKS = 6000;
const BLOCK_VALUES = [3, 3, 4, 4];
const BLOCK_SIZE = 14;
const NEAR = 0.1;
const FAR = 400;
const GLOW_SHRINK = 4;
const MAX_LINES = 1080;

export type Quaternion = [number, number, number, number];
export type Tone = [red: number, green: number, blue: number, heat: number];

export interface Block {
  center: Vec3;
  size: Vec3;
  turn: Quaternion;
  tone: Tone;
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
  haze: number;
  speed: number;
  punch: number;
  dim: number;
  time: number;
}

const toUnit = (vector: Vec3) =>
  scaled(vector, 1 / Math.max(1e-6, Math.hypot(vector.x, vector.y, vector.z)));
const dot = (first: Vec3, second: Vec3) =>
  first.x * second.x + first.y * second.y + first.z * second.z;

const getCameraMatrix = (shot: Shot, aspect: number) => {
  const back = toUnit(add(shot.eye, scaled(shot.target, -1)));
  const right = toUnit(cross(shot.above, back));
  const above = cross(back, right);
  const zoom = 1 / Math.tan(shot.view / 2);
  const rows = [
    { axis: right, factor: zoom / aspect },
    { axis: above, factor: zoom },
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

export const createRunRenderer = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("webgl2", { antialias: false, alpha: false });
  if (!context) return;
  const blocks = createProgram(context, BLOCK_VERTEX, BLOCK_FRAGMENT);
  const blur = createProgram(context, SCREEN_VERTEX, BLUR_FRAGMENT);
  const finish = createProgram(context, SCREEN_VERTEX, FINISH_FRAGMENT);
  const values = new Float32Array(MAX_BLOCKS * BLOCK_SIZE);
  const lightValues = new Float32Array(MAX_LIGHTS * 4);
  let count = 0;
  let lightCount = 0;

  const array = context.createVertexArray();
  context.bindVertexArray(array);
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
  context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
  context.bufferData(context.ARRAY_BUFFER, new Float32Array(getCube()), context.STATIC_DRAW);
  bindValues([3, 3, 2], 0, 0);
  context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
  context.bufferData(context.ARRAY_BUFFER, values.byteLength, context.DYNAMIC_DRAW);
  bindValues(BLOCK_VALUES, 3, 1);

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
      if (count === MAX_BLOCKS) return;
      const offset = count * BLOCK_SIZE;
      values[offset] = block.center.x;
      values[offset + 1] = block.center.y;
      values[offset + 2] = block.center.z;
      values[offset + 3] = block.size.x;
      values[offset + 4] = block.size.y;
      values[offset + 5] = block.size.z;
      values.set(block.turn, offset + 6);
      values.set(block.tone, offset + 10);
      count++;
    },
    addLight: (light: Light) => {
      if (lightCount === MAX_LIGHTS) return;
      lightValues.set([light.spot.x, light.spot.y, light.spot.z, light.power], lightCount * 4);
      lightCount++;
    },
    draw: (shot: Shot) => {
      resize();
      context.bindVertexArray(array);
      context.bufferSubData(context.ARRAY_BUFFER, 0, values, 0, count * BLOCK_SIZE);
      context.bindFramebuffer(context.FRAMEBUFFER, smoothBuffer);
      context.viewport(0, 0, picture.width, picture.height);
      context.clearColor(0, 0, 0, 1);
      context.enable(context.DEPTH_TEST);
      context.clear(context.COLOR_BUFFER_BIT | context.DEPTH_BUFFER_BIT);
      context.useProgram(blocks.program);
      context.uniformMatrix4fv(
        blocks.locate("camera"),
        false,
        getCameraMatrix(shot, picture.width / picture.height),
      );
      context.uniform3f(blocks.locate("eye"), shot.eye.x, shot.eye.y, shot.eye.z);
      context.uniform1f(blocks.locate("haze"), shot.haze);
      context.uniform4fv(blocks.locate("lights"), lightValues);
      context.drawArraysInstanced(context.TRIANGLES, 0, 36, count);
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
      drawGlow(picture, glows[0], 1, 0, 0.5);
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
      count = 0;
      lightCount = 0;
      lightValues.fill(0);
    },
  };
};

export type RunRenderer = NonNullable<ReturnType<typeof createRunRenderer>>;
