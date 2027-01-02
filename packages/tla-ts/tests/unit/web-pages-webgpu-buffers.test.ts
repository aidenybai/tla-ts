import { expect, it } from "vite-plus/test";
import { checkGpu } from "./web-gpu-check";

it("maps a buffer and hands its bytes back", async () => {
  expect(
    await checkGpu(`
const device = await getDevice();
const buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_WRITE | GPUBufferUsage.COPY_SRC, mappedAtCreation: true });
expectSame("the size, the usage and the state", [buffer.size, buffer.usage, buffer.mapState], [16, 6, "mapped"]);
const first = buffer.getMappedRange(0, 8);
expectSame("the error for a range that overlaps", await getThrown(() => buffer.getMappedRange(0, 16)), "OperationError");
expectSame("the error for a crooked offset", await getThrown(() => buffer.getMappedRange(4, 4)), "OperationError");
expectSame("the error of detaching a range", await getThrown(() => structuredClone(first, { transfer: [first] })), "TypeError");
const second = buffer.getMappedRange(8);
new Uint8Array(first).set([1, 2, 3]);
new Uint8Array(second)[7] = 4;
buffer.unmap();
expectSame("the lengths of the ranges after unmap", [first.byteLength, second.byteLength, buffer.mapState], [0, 0, "unmapped"]);
expectSame("the error without a map", await getThrown(() => buffer.getMappedRange()), "OperationError");
const wait = buffer.mapAsync(GPUMapMode.WRITE);
expectSame("the state before the answer", buffer.mapState, "pending");
await wait;
expectSame("the state after the answer", buffer.mapState, "mapped");
const view = new Uint8Array(buffer.getMappedRange());
expectSame("the bytes", view, [1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4]);
buffer.unmap();
const stopped = getThrown(() => buffer.mapAsync(GPUMapMode.WRITE));
buffer.unmap();
expectSame("the error of a map that the page gives up", await stopped, "AbortError");
const ask = async (...given) => {
  device.pushErrorScope("validation");
  const name = await getThrown(() => buffer.mapAsync(...given));
  return [name, (await device.popErrorScope()) !== null];
};
expectSame("the error for the wrong mode", await ask(GPUMapMode.READ), ["OperationError", true]);
expectSame("the error for a crooked range", await ask(GPUMapMode.WRITE, 0, 6), ["OperationError", true]);
expectSame("the error for a range that is too long", await ask(GPUMapMode.WRITE, 8, 16), ["OperationError", true]);
await buffer.mapAsync(GPUMapMode.WRITE);
const last = buffer.getMappedRange();
device.destroy();
expectSame("the length of a range of a lost device", last.byteLength, 0);
`),
  ).toBe('<<"Error: the test ended">>');
});

it("copies, clears and writes buffers on the queue", async () => {
  expect(
    await checkGpu(`
const device = await getDevice();
const make = (size, usage) => device.createBuffer({ size, usage });
const source = make(16, GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
const target = make(16, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
device.queue.writeBuffer(source, 4, new Uint16Array([1, 2, 3, 4]), 1, 2);
const encoder = device.createCommandEncoder({ label: "encoder" });
encoder.pushDebugGroup("group");
encoder.copyBufferToBuffer(source, target);
encoder.clearBuffer(target, 0, 4);
encoder.copyBufferToBuffer(source, 4, target, 12, 4);
encoder.insertDebugMarker("marker");
encoder.popDebugGroup();
const commands = encoder.finish({ label: "commands" });
expectSame("the labels", [encoder.label, commands.label], ["encoder", "commands"]);
device.queue.submit([commands]);
await device.queue.onSubmittedWorkDone();
await target.mapAsync(GPUMapMode.READ);
expectSame("the bytes", new Uint8Array(target.getMappedRange()), [0, 0, 0, 0, 2, 0, 3, 0, 0, 0, 0, 0, 2, 0, 3, 0]);
const submit = (act) => getInvalid(device, () => {
  const other = device.createCommandEncoder();
  act(other);
  device.queue.submit([other.finish()]);
});
expectSame("whether commands can use a mapped buffer", await submit((one) => one.clearBuffer(target)), true);
target.unmap();
expectSame("whether they can use it afterwards", await submit((one) => one.clearBuffer(target)), false);
target.destroy();
expectSame("whether they can use a destroyed buffer", await submit((one) => one.clearBuffer(target)), true);
expectSame("whether commands run twice", await getInvalid(device, () => device.queue.submit([commands])), true);
`),
  ).toBe('<<"Error: the test ended">>');
});

it("refuses buffers and commands that aren't allowed", async () => {
  expect(
    await checkGpu(`
const device = await getDevice();
const { COPY_SRC, COPY_DST, MAP_READ, MAP_WRITE, UNIFORM } = GPUBufferUsage;
const make = (size, usage, mappedAtCreation = false) => device.createBuffer({ size, usage, mappedAtCreation });
expectSame("whether a buffer needs a use", await getInvalid(device, () => make(4, 0)), true);
expectSame("whether a buffer can be for reading and uniforms", await getInvalid(device, () => make(4, MAP_READ | UNIFORM)), true);
expectSame("whether a buffer can be empty", await getInvalid(device, () => make(0, MAP_WRITE | COPY_SRC)), false);
expectSame("whether a buffer can be too large", await getInvalid(device, () => make(268435460, COPY_SRC)), true);
expectSame("the error for a mapped buffer of 2 bytes", await getThrown(() => make(2, COPY_SRC, true)), "RangeError");
const source = make(16, COPY_SRC | COPY_DST);
const target = make(16, COPY_DST);
const encode = (act) => getInvalid(device, () => {
  const encoder = device.createCommandEncoder();
  act(encoder);
  encoder.finish();
});
expectSame("whether an open group is allowed", await encode((one) => one.pushDebugGroup("open")), true);
expectSame("whether a group can end without a start", await encode((one) => one.popDebugGroup()), true);
expectSame("whether a buffer can be copied to itself", await encode((one) => one.copyBufferToBuffer(source, 0, source, 8, 4)), true);
expectSame("whether a use that is missing counts", await encode((one) => one.copyBufferToBuffer(target, 0, source, 0, 4)), true);
expectSame("whether a size can be crooked", await encode((one) => one.copyBufferToBuffer(source, 0, target, 0, 6)), true);
expectSame("whether a copy can pass the end", await encode((one) => one.copyBufferToBuffer(source, 0, target, 12, 8)), true);
expectSame("whether a clear can pass the end", await encode((one) => one.clearBuffer(source, 20)), true);
const queue = device.queue;
expectSame("the error for data that is too short", await getThrown(() => queue.writeBuffer(target, 0, new Uint8Array(4), 2, 4)), "OperationError");
expectSame("the error for data of 2 bytes", await getThrown(() => queue.writeBuffer(target, 0, new Uint8Array(2))), "OperationError");
expectSame("whether a write can pass the end", await getInvalid(device, () => queue.writeBuffer(target, 16, new Uint8Array(4))), true);
const encoder = device.createCommandEncoder();
encoder.finish();
expectSame("whether an encoder ends twice", await getInvalid(device, () => encoder.finish()), true);
expectSame("whether an encoder goes on after its end", await getInvalid(device, () => encoder.clearBuffer(source)), true);
const other = await getDevice();
expectSame("whether a queue takes buffers of another device", await getInvalid(other, () => other.queue.writeBuffer(target, 0, new Uint8Array(4))), true);
`),
  ).toBe('<<"Error: the test ended">>');
});
