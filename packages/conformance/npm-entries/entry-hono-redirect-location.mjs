import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const builds = process.argv.slice(2);
if (builds.length === 0) builds.push("hono");

const redirectTo = async (Hono, next) => {
  const app = new Hono();
  app.get("/go", (c) => c.redirect(c.req.query("next") ?? "/"));
  app.onError((_err, c) => c.text("error", 500));
  const response = await app.request("http://localhost/go?next=" + encodeURIComponent(next));
  return { status: response.status, location: response.headers.get("location") };
};

const load = async (specifier) => {
  const mod = await import(specifier);
  return mod.Hono ?? require(specifier).Hono;
};

for (const specifier of builds) {
  const Hono = await load(specifier);
  const plain = await redirectTo(Hono, "/a");
  const multibyte = await redirectTo(Hono, "/\u3042");
  const carrier = await redirectTo(Hono, "//evil.example");
  const hostile = await redirectTo(Hono, "/a\nb");

  const controls =
    plain.status === 302 &&
    plain.location === "/a" &&
    multibyte.status === 302 &&
    multibyte.location === "/%E3%81%82" &&
    carrier.status === 302 &&
    carrier.location === "//evil.example";

  const leaked = hostile.status === 500;

  console.log(specifier, "redirect(line feed) =", hostile.status, JSON.stringify(hostile.location));
  console.log(specifier, JSON.stringify({ leaked: leaked, fixed: !leaked, controls: controls }));
}
