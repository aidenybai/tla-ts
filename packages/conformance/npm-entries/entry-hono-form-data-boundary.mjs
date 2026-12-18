import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const builds = process.argv.slice(2);
if (builds.length === 0) builds.push("hono");

const post = async (Hono, contentType, body) => {
  const app = new Hono();
  app.post("/f", async (c) => c.json(await c.req.parseBody()));
  app.onError((_err, c) => c.text("error", 500));
  const response = await app.request(
    new Request("http://localhost/f", {
      method: "POST",
      headers: { "content-type": contentType },
      body,
    }),
  );
  return { status: response.status, body: await response.text() };
};

const load = async (specifier) => {
  const mod = await import(specifier);
  return mod.Hono ?? require(specifier).Hono;
};

for (const specifier of builds) {
  const Hono = await load(specifier);
  const form = await post(
    Hono,
    "multipart/form-data; boundary=b",
    '--b\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--b--\r\n',
  );
  const urlencoded = await post(Hono, "application/x-www-form-urlencoded", "a=1");
  const plain = await post(Hono, "text/plain", "a=1");
  const unframed = await post(Hono, "multipart/form-data", "x=1");

  const controls =
    form.status === 200 &&
    form.body === '{"a":"1"}' &&
    urlencoded.status === 200 &&
    urlencoded.body === '{"a":"1"}' &&
    plain.status === 200 &&
    plain.body === "{}";

  const leaked = unframed.status === 500;

  console.log(
    specifier,
    "parseBody(multipart/form-data, no boundary) =",
    unframed.status,
    JSON.stringify(unframed.body),
  );
  console.log(specifier, JSON.stringify({ leaked: leaked, fixed: !leaked, controls: controls }));
}
