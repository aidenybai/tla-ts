import Stream from "node:stream";
import Zlib from "node:zlib";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const builds = process.argv.slice(2);
if (builds.length === 0) builds.push("@hapi/hapi");

const makeServer = async (Hapi) => {
  const server = Hapi.server({ port: 0 });
  server.route({
    method: "GET",
    path: "/stream",
    handler(request, h) {
      const total = 4000;
      const bytes = parseInt(request.headers["x-flush"]) || 100;
      const stream = new Stream.Readable({ read() {} });
      let started = false;
      stream.setCompressor = (compressor) => {
        started = true;
        setImmediate(() => {
          let sent = 0;
          for (sent = 0; sent < total - bytes; sent += bytes) {
            stream.push(Buffer.alloc(bytes));
            compressor.flush();
          }
          stream.push(Buffer.alloc(total - sent));
          stream.push(null);
        });
      };
      stream._read = () => {
        if (!started) {
          started = true;
          stream.push(Buffer.alloc(total));
          stream.push(null);
        }
      };
      return h.response(stream).type("text/html").etag("abc");
    },
  });
  await server.initialize();
  return server;
};

const get = async (server, headers) => {
  const response = await server.inject({ method: "GET", url: "/stream", headers });
  return {
    status: response.statusCode,
    etag: response.headers.etag,
    body: Buffer.from(response.rawPayload),
  };
};

const load = async (specifier) => {
  const mod = await import(specifier);
  return mod.default ?? mod.Hapi ?? require(specifier);
};

for (const specifier of builds) {
  const Hapi = await load(specifier);
  const server = await makeServer(Hapi);
  const identity = await get(server, { "x-flush": "500" });
  const identityAgain = await get(server, { "x-flush": "20" });
  const small = await get(server, { "accept-encoding": "gzip", "x-flush": "500" });
  const large = await get(server, { "accept-encoding": "gzip", "x-flush": "20" });
  const echoed = await get(server, {
    "accept-encoding": "gzip",
    "x-flush": "500",
    "if-none-match": small.etag,
  });

  const controls =
    identity.status === 200 &&
    identityAgain.status === 200 &&
    identity.body.length === 4000 &&
    identityAgain.body.equals(identity.body) &&
    identity.etag === identityAgain.etag &&
    !identity.etag.startsWith("W/") &&
    identity.etag !== small.etag &&
    small.etag.includes("-gzip") &&
    Zlib.gunzipSync(small.body).length === 4000 &&
    Zlib.gunzipSync(large.body).length === 4000 &&
    echoed.status === 304 &&
    echoed.etag === small.etag;

  const leaked =
    small.body.length !== large.body.length &&
    small.etag === large.etag &&
    !small.etag.startsWith("W/");

  console.log(
    specifier,
    "gzip bytes =",
    small.body.length + "/" + large.body.length,
    "etag =",
    JSON.stringify(small.etag),
  );
  console.log(specifier, JSON.stringify({ leaked: leaked, fixed: !leaked, controls: controls }));
}
