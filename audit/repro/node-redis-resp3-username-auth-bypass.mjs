import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const { createClient } = require("redis");
const packageVersion = require("redis/package.json").version;
const port = Number(process.env.REDIS_PORT ?? 6379);
const host = process.env.REDIS_HOST ?? "127.0.0.1";

const probe = async (resp) => {
  const client = createClient({
    socket: { host, port, connectTimeout: 1500, reconnectStrategy: false },
    username: "bob",
    RESP: resp,
  });
  client.on("error", () => {});
  try {
    await client.connect();
    const whoami = await client.sendCommand(["ACL", "WHOAMI"]);
    await client.set("allowed:key", `resp${resp}`);
    let forbidden;
    try {
      forbidden = `set=${await client.set("forbidden:key", `resp${resp}`)}`;
    } catch (error) {
      forbidden = `error=${String(error.message).split("\n")[0]}`;
    }
    console.log(
      `RESP=${resp}: connected=true whoami=${whoami} allowedKey=setOK forbiddenKey=${forbidden}`,
    );
    await client.disconnect();
  } catch (error) {
    console.log(
      `RESP=${resp}: connected=false error=${error.code ?? error.name}:${String(error.message).split("\n")[0]}`,
    );
    try {
      await client.disconnect();
    } catch {}
  }
};

console.log(
  `redis=${packageVersion} redisEndpoint=${host}:${port} configuredUsername=bob configuredPassword=none bobAllows=allowed:* only`,
);
await probe(2);
await probe(3);
