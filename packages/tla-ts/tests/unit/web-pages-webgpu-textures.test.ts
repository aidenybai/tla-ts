import { expect, it } from "vite-plus/test";
import { checkGpu } from "./web-gpu-check";

it("copies texels between buffers and textures", async () => {
  expect(
    await checkGpu(`
const device = await getDevice();
const usage = GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
const first = device.createTexture({ size: { width: 4, height: 2, depthOrArrayLayers: 2 }, mipLevelCount: 2, format: "rg8uint", usage, label: "first" });
expectSame("the texture", [first.width, first.height, first.depthOrArrayLayers, first.mipLevelCount, first.sampleCount, first.dimension, first.format, first.usage, first.label], [4, 2, 2, 2, 1, "2d", "rg8uint", 3, "first"]);
const bytes = Uint8Array.from({ length: 40 }, (_, index) => index);
device.queue.writeTexture({ texture: first, origin: [1, 0, 1] }, bytes, { offset: 1, bytesPerRow: 10 }, [2, 2]);
device.queue.writeTexture({ texture: first, mipLevel: 1 }, bytes, { bytesPerRow: 4, rowsPerImage: 1 }, { width: 2, depthOrArrayLayers: 2 });
const second = device.createTexture({ size: [4, 2, 3], dimension: "3d", format: "rg8uint", usage });
const buffer = device.createBuffer({ size: 1024, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
const encoder = device.createCommandEncoder();
encoder.copyTextureToTexture({ texture: first, origin: { z: 1 } }, { texture: second, origin: [0, 0, 2] }, [4, 2, 1]);
encoder.copyTextureToBuffer({ texture: second, origin: [0, 0, 1] }, { buffer, bytesPerRow: 256, rowsPerImage: 2 }, [4, 2, 2]);
encoder.copyTextureToBuffer({ texture: first, mipLevel: 1, origin: [0, 0, 1] }, { buffer, offset: 16 }, [2, 1, 1]);
device.queue.submit([encoder.finish()]);
await buffer.mapAsync(GPUMapMode.READ);
const range = buffer.getMappedRange();
const getBytes = (at, size) => new Uint8Array(range, at, size);
expectSame("a layer that nothing wrote", getBytes(0, 8), [0, 0, 0, 0, 0, 0, 0, 0]);
expectSame("the first row", getBytes(512, 8), [0, 0, 1, 2, 3, 4, 0, 0]);
expectSame("the second row", getBytes(768, 8), [0, 0, 11, 12, 13, 14, 0, 0]);
expectSame("the small level", getBytes(16, 4), [4, 5, 6, 7]);
`),
  ).toBe('<<"Error: the test ended">>');
});

it("copies depth and stencil one by one", async () => {
  expect(
    await checkGpu(`
const device = await getDevice();
const usage = GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
const both = device.createTexture({ size: [2, 2], format: "depth24plus-stencil8", usage });
const same = device.createTexture({ size: [2, 2], format: "depth24plus-stencil8", usage });
const write = (texture, aspect, size = [2, 2]) => getInvalid(device, () => device.queue.writeTexture({ texture, aspect }, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), { bytesPerRow: 4 }, size));
expectSame("whether the page writes hidden depth", await write(both, "depth-only"), true);
expectSame("whether it writes both aspects at once", await write(both, "all"), true);
expectSame("whether it writes a part of the stencil", await write(both, "stencil-only", [1, 2]), true);
expectSame("whether it can't write the stencil", await write(both, "stencil-only"), false);
const source = device.createBuffer({ size: 512, usage: GPUBufferUsage.COPY_SRC });
const buffer = device.createBuffer({ size: 512, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
const encode = (act) => getInvalid(device, () => {
  const encoder = device.createCommandEncoder();
  act(encoder);
  device.queue.submit([encoder.finish()]);
});
expectSame("whether one aspect goes to a texture", await encode((one) => one.copyTextureToTexture({ texture: both, aspect: "stencil-only" }, { texture: same }, [2, 2])), true);
expectSame("whether rows need 256 bytes", await encode((one) => one.copyTextureToBuffer({ texture: both, aspect: "stencil-only" }, { buffer, bytesPerRow: 4 }, [2, 2])), true);
expectSame("whether a copy fails", await encode((one) => {
  one.copyTextureToTexture({ texture: both }, { texture: same }, [2, 2]);
  one.copyTextureToBuffer({ texture: same, aspect: "stencil-only" }, { buffer, bytesPerRow: 256 }, [2, 2]);
}), false);
await buffer.mapAsync(GPUMapMode.READ);
const range = new Uint8Array(buffer.getMappedRange());
expectSame("the stencil", [range[0], range[1], range[256], range[257]], [1, 2, 5, 6]);
const deep = device.createTexture({ size: [2, 2], format: "depth32float", usage });
expectSame("whether float depth comes from a buffer", await encode((one) => one.copyBufferToTexture({ buffer: source, bytesPerRow: 256 }, { texture: deep }, [2, 2])), true);
`),
  ).toBe('<<"Error: the test ended">>');
});

it("refuses textures, views and samplers that aren't allowed", async () => {
  expect(
    await checkGpu(`
const device = await getDevice();
const { COPY_SRC, COPY_DST, TEXTURE_BINDING, STORAGE_BINDING, RENDER_ATTACHMENT } = GPUTextureUsage;
const make = (more) => device.createTexture({ size: [4, 4], format: "rgba8unorm", usage: COPY_SRC | COPY_DST, ...more });
const isBad = (more) => getInvalid(device, () => make(more));
const getError = (more) => getThrown(() => make(more));
expectSame("the error for a size without sides", await getError({ size: [] }), "TypeError");
expectSame("the error for a size of 4 sides", await getError({ size: [1, 1, 1, 1] }), "TypeError");
expectSame("the error for a format without its feature", await getError({ format: "bc1-rgba-unorm" }), "TypeError");
expectSame("whether a side can be 0", await isBad({ size: [0, 4] }), true);
expectSame("whether a texture can be too wide", await isBad({ size: [8193] }), true);
expectSame("whether 3 levels are too many", await isBad({ mipLevelCount: 3 }), false);
expectSame("whether 4 levels are too many", await isBad({ mipLevelCount: 4 }), true);
expectSame("whether 4 samples need a render attachment", await isBad({ sampleCount: 4 }), true);
expectSame("whether 4 samples aren't allowed", await isBad({ sampleCount: 4, usage: RENDER_ATTACHMENT }), false);
expectSame("whether signed bytes can be drawn to", await isBad({ format: "r8snorm", usage: RENDER_ATTACHMENT }), true);
expectSame("whether shaders can store into sRGB", await isBad({ format: "rgba8unorm-srgb", usage: STORAGE_BINDING }), true);
expectSame("whether depth can have 3 dimensions", await isBad({ format: "depth16unorm", dimension: "3d" }), true);
expectSame("whether views can have another format", await isBad({ viewFormats: ["r32float"] }), true);
const texture = make({ size: [4, 4, 6], mipLevelCount: 3, viewFormats: ["rgba8unorm-srgb"], usage: TEXTURE_BINDING | COPY_DST });
const isBadView = (descriptor) => getInvalid(device, () => texture.createView(descriptor));
expectSame("whether the default view is bad", await isBadView(), false);
expectSame("whether a cube is bad", await isBadView({ dimension: "cube", format: "rgba8unorm-srgb" }), false);
expectSame("whether a view can have an unknown format", await isBadView({ format: "r32float" }), true);
expectSame("whether one image can have 6 layers", await isBadView({ dimension: "2d", arrayLayerCount: 6 }), true);
expectSame("whether a view can have too many levels", await isBadView({ baseMipLevel: 1, mipLevelCount: 3 }), true);
expectSame("whether a view can have another use", await isBadView({ usage: STORAGE_BINDING }), true);
expectSame("whether colors have a depth", await isBadView({ aspect: "depth-only" }), true);
expectSame("the error for an unknown channel", await getThrown(() => texture.createView({ swizzle: "rgbx" })), "TypeError");
const isBadSampler = (descriptor) => getInvalid(device, () => device.createSampler(descriptor));
expectSame("whether the default sampler is bad", await isBadSampler(), false);
expectSame("whether levels can be upside down", await isBadSampler({ lodMinClamp: 2, lodMaxClamp: 1 }), true);
expectSame("whether an anisotropic sampler can take the nearest texel", await isBadSampler({ maxAnisotropy: 2 }), true);
const write = (layout, size, origin = []) => getInvalid(device, () => device.queue.writeTexture({ texture, origin }, new Uint8Array(64), layout, size));
expectSame("whether a write can pass the edge", await write({}, [4], [1]), true);
expectSame("whether rows need a length", await write({}, [4, 2]), true);
expectSame("whether rows can overlap", await write({ bytesPerRow: 12 }, [4, 2]), true);
expectSame("whether the data can be too short", await write({ bytesPerRow: 16, offset: 1 }, [4, 4]), true);
expectSame("whether an empty copy is bad", await write({}, [0, 0, 0], [4, 4, 6]), false);
const copy = (layer) => getInvalid(device, () => {
  const both = make({ size: [4, 4, 2] });
  const encoder = device.createCommandEncoder();
  encoder.copyTextureToTexture({ texture: both }, { texture: both, origin: [0, 0, layer] }, [4, 4]);
  encoder.finish();
});
expectSame("whether a layer can go to itself", await copy(0), true);
expectSame("whether a layer can't go to another one", await copy(1), false);
texture.destroy();
expectSame("whether a destroyed texture can be written", await write({}, [4]), true);
expectSame("whether a destroyed texture has no views", await isBadView(), false);
`),
  ).toBe('<<"Error: the test ended">>');
});
