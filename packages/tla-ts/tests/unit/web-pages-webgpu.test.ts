import { expect, it } from "vite-plus/test";
import { checkGpu } from "./web-gpu-check";

it("gives an adapter that makes one device", async () => {
  expect(
    await checkGpu(`
const gpu = navigator.gpu;
expectSame("an adapter of an unknown level", await gpu.requestAdapter({ featureLevel: "none" }), null);
const adapter = await gpu.requestAdapter({ forceFallbackAdapter: true });
if (adapter === (await gpu.requestAdapter())) throw new Error("two requests gave the same adapter");
expectSame("whether the features stay the same object", adapter.features === adapter.features, true);
expectSame("whether an adapter has the core features", adapter.features.has("core-features-and-limits"), true);
expectSame("whether an adapter has a feature that isn't one", adapter.features.has("none"), false);
expectSame("the limit of bind groups", adapter.limits.maxBindGroups, 4);
expectSame("the smallest subgroup", adapter.info.subgroupMinSize, 4);
const ask = (descriptor) => getThrown(() => adapter.requestDevice(descriptor));
expectSame("the error for an unknown feature", await ask({ requiredFeatures: ["none"] }), "TypeError");
expectSame("the error for an unknown limit", await ask({ requiredLimits: { none: 1 } }), "OperationError");
expectSame("the error for a limit that is too good", await ask({ requiredLimits: { maxBindGroups: 1000 } }), "OperationError");
expectSame("the error for an alignment that is no power of 2", await ask({ requiredLimits: { minUniformBufferOffsetAlignment: 257 } }), "OperationError");
expectSame("the error for a negative limit", await ask({ requiredLimits: { maxBindGroups: -1 } }), "TypeError");
const device = await adapter.requestDevice({
  label: "first",
  defaultQueue: { label: "its queue" },
  requiredFeatures: ["texture-compression-bc"],
  requiredLimits: { maxBindGroups: 1, minUniformBufferOffsetAlignment: 512, none: undefined },
});
expectSame("the features", [...device.features].sort(), "core-features-and-limits,texture-compression-bc");
expectSame("limits that are worse than the defaults", [device.limits.maxBindGroups, device.limits.minUniformBufferOffsetAlignment], [4, 256]);
expectSame("the labels", [device.label, device.queue.label], ["first", "its queue"]);
expectSame("whether the queue stays the same object", device.queue === device.queue, true);
expectSame("the error for a second device", await ask(), "OperationError");
`),
  ).toBe('<<"Error: the test ended">>');
});

it("keeps error scopes until the device is lost", async () => {
  expect(
    await checkGpu(`
const device = await getDevice();
expectSame("the error without a scope", await getThrown(() => device.popErrorScope()), "OperationError");
expectSame("the error for an unknown filter", await getThrown(() => device.pushErrorScope("none")), "TypeError");
device.pushErrorScope("validation");
expectSame("the error of an empty scope", await device.popErrorScope(), null);
const error = new GPUValidationError("wrong");
expectSame("the message", error.message, "wrong");
expectSame("whether it is a GPUError", error instanceof GPUError, true);
const event = new GPUUncapturedErrorEvent("uncapturederror", { error });
expectSame("whether an event keeps its error", event.error === error, true);
let told = 0;
device.onuncapturederror = () => told++;
device.dispatchEvent(event);
expectSame("the events that the device heard", told, 1);
let isLost = false;
device.lost.then(() => {
  isLost = true;
});
device.pushErrorScope("internal");
device.destroy();
await null;
expectSame("whether a device is lost at once", isLost, false);
const info = await device.lost;
expectSame("the reason", info.reason, "destroyed");
expectSame("whether there is one promise", device.lost === device.lost, true);
device.destroy();
expectSame("the error of a lost device", await device.popErrorScope(), null);
expectSame("the error of a lost device without a scope", await device.popErrorScope(), null);
`),
  ).toBe('<<"Error: the test ended">>');
});
