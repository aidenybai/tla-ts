import { formatValue } from "../../src/values";
import { getPageResult } from "./web-page-check";

const CHECKS = `<script>
const expectSame = (label, found, expected) => {
  const text = found === null || typeof found !== "object" ? String(found) : Array.from(found).join();
  if (text !== String(expected)) throw new Error(label + " is " + text + " instead of " + expected);
};
const getThrown = async (act) => {
  try {
    await act();
  } catch (error) {
    return error.name;
  }
  return "nothing";
};
const getDevice = async (descriptor) => (await navigator.gpu.requestAdapter()).requestDevice(descriptor);
const getInvalid = async (device, act) => {
  device.pushErrorScope("validation");
  act();
  return (await device.popErrorScope()) !== null;
};
const run = async (test) => {
  await test();
  throw new Error("the test ended");
};
</script>`;

export const checkGpu = async (script: string) => {
  const result = await getPageResult(`${CHECKS}\n<script>run(async () => {${script}});</script>`);
  return (
    result.failure?.message ?? formatValue(result.violation?.trace.at(-1)?.state.errors ?? "no end")
  );
};
