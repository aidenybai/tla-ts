import net from "node:net";
import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const { Netmask } = require("netmask");

for (const input of ["+1::/64", "0x1::/64", "10.0.0.0/8evil", "10.0.0.0/0x8"]) {
  const address = input.split("/")[0];
  let network;
  try {
    network = new Netmask(input);
  } catch (error) {
    network = `REJECTED (${error.message})`;
  }
  console.log(`${JSON.stringify(input)} net.isIP=${net.isIP(address)} => ${network}`);
}
