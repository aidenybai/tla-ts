import { registerHooks } from "node:module";
import { Session } from "node:inspector/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readService } from "#explore";

interface OpenRequest {
  effect: () => unknown;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

const source = process.argv[2];
const open: OpenRequest[] = [];
Object.assign(globalThis, {
  request: (_label: string, effect: () => unknown) =>
    new Promise((resolve, reject) => open.push({ effect, resolve, reject })),
});
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "tla-ts:io"
      ? {
          url: "data:text/javascript,export const request = globalThis.request;",
          shortCircuit: true,
        }
      : next(specifier, context),
});
const inspector = new Session();
inspector.connect();
await inspector.post("Profiler.enable");
await inspector.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
const service = await import(pathToFileURL(source).href);
const functions = readService(source);
let state = 1;
for (let step = 0; step < 300; step++) {
  state = (state * 48271) % 2147483647;
  const position = state % (functions.actions.length + open.length);
  if (position < functions.actions.length) {
    const action = functions.actions[position];
    Promise.resolve(service[action.name](...action.args)).catch(() => undefined);
  } else {
    const request = open.splice(position - functions.actions.length, 1)[0];
    try {
      request.resolve(request.effect());
    } catch (error) {
      request.reject(error);
    }
  }
  await new Promise((resolve) => setImmediate(resolve));
}
const taken = await inspector.post("Profiler.takePreciseCoverage");
const ranges = taken.result
  .filter((script) => script.url.startsWith("file:"))
  .map((script) => [
    fileURLToPath(script.url),
    script.functions.flatMap((entry) =>
      entry.ranges.map((range) => [range.startOffset, range.endOffset, range.count]),
    ),
  ]);
process.stdout.write(JSON.stringify(Object.fromEntries(ranges)), () => process.exit(0));
