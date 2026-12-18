import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const Redis = require("ioredis");
const packageVersion = require("ioredis/package.json").version;
const port = Number(process.env.REDIS_PORT ?? 6379);
const host = process.env.REDIS_HOST ?? "127.0.0.1";

const probe = async (scheme, username, password) => {
  const url = `${scheme}://${username}:${password}@${host}:${port}`;
  const client = new Redis(url, {
    lazyConnect: true,
    connectTimeout: 1500,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  let streamError = "";
  client.on("error", (error) => {
    streamError ||= `${error.code ?? error.name}:${error.message}`;
  });
  try {
    await client.connect();
    const pong = await client.ping();
    const whoami = await client.call("ACL", "WHOAMI");
    await client.set("audit:key", scheme);
    const get = await client.get("audit:key");
    console.log(
      `${scheme}: connected=true tls=${client.options.tls ? "true" : "undefined"} ping=${pong} whoami=${whoami} get=${get}`,
    );
  } catch (error) {
    console.log(
      `${scheme}: connected=false tls=${client.options.tls ? "true" : "undefined"} error=${streamError || `${error.code ?? error.name}:${error.message}`}`,
    );
  }
  try {
    client.disconnect();
  } catch {}
};

console.log(`ioredis=${packageVersion} redisEndpoint=${host}:${port}`);
await probe("REDISS", "alice", "s3cret");
await probe("rediss", "alice", "s3cret");
