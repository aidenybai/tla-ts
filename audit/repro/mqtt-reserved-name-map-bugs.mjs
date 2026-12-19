import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const nodeModulesDir = process.env.MQTT_NODE_MODULES;
const packageJsonPath = nodeModulesDir ? join(nodeModulesDir, "mqtt/package.json") : "";
if (!packageJsonPath || !existsSync(packageJsonPath)) {
  console.error("Set MQTT_NODE_MODULES to a node_modules containing mqtt@5.18.0");
  process.exit(1);
}
const installedVersion = JSON.parse(readFileSync(packageJsonPath, "utf8")).version;
if (installedVersion !== "5.18.0") {
  console.error(`Expected mqtt@5.18.0, found ${installedVersion}`);
  process.exit(1);
}

const lab = mkdtempSync(join(tmpdir(), "mqtt-reserved-map-repro-"));
symlinkSync(resolve(nodeModulesDir), join(lab, "node_modules"), "dir");
writeFileSync(
  join(lab, "check.mjs"),
  `import mqtt from "mqtt";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
console.log("mqtt=" + require("mqtt/package.json").version);
const TopicAliasSend = require("./node_modules/mqtt/build/lib/topic-alias-send.js").default;
const aliases = new TopicAliasSend(3);
const inheritedAlias = aliases.getAliasByTopic("constructor");
console.log("alias_for_unregistered_constructor=" + (typeof inheritedAlias) + " " + inheritedAlias.name);
aliases.put("__proto__", 1);
console.log("alias_for___proto___after_put=" + String(aliases.getAliasByTopic("__proto__")));
console.log(
  "topic_to_alias_prototype=" +
    (Object.getPrototypeOf(aliases.topicToAlias) === Object.prototype ? "Object.prototype" : "null"),
);
try {
  mqtt.connect("constructor://localhost:1883", { connectTimeout: 500, reconnectPeriod: 0 });
  console.log("constructor_scheme_error=none");
} catch (error) {
  console.log("constructor_scheme_error=" + error.name + ": " + error.message);
}
process.exit(0);
`,
);

const child = spawn(process.execPath, [join(lab, "check.mjs")], {
  cwd: lab,
  env: { ...process.env, NODE_ENV: "production" },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", (chunk) => {
  output += chunk;
});
child.stderr.on("data", (chunk) => {
  output += chunk;
});

const exitCode = await new Promise((resolveExit) => {
  child.once("exit", (code) => resolveExit(code ?? 1));
});
rmSync(lab, { recursive: true, force: true });
process.stdout.write(output);
process.exit(exitCode);
