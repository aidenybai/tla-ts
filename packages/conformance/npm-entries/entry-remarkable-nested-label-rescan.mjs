const plainDoc = '# T\n\n- a\n- b\n\n[l](/u "t") and *e*\n';
const plainWant =
  '<h1>T</h1>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n<p><a href="/u" title="t">l</a> and <em>e</em></p>\n';
const bracketsDoc = "[[[a]]] and [b](/u)\n";
const bracketsWant = '<p>[[[a]]] and <a href="/u">b</a></p>\n';
const nestedDoc = "[a [b] c](/u)\n";
const nestedWant = '<p><a href="/u">a [b] c</a></p>\n';

const size = 20000;
const example = "[".repeat(size) + "a" + "]".repeat(size);
const expected = "<p>" + example + "</p>\n";

const load = async (specifier) => {
  const loaded = await import(
    specifier.startsWith(".") ? new URL(specifier, "file://" + process.cwd() + "/").href : specifier
  );
  return loaded.Remarkable ?? loaded.default?.Remarkable ?? loaded.default;
};

export const verify = async (modulePath) => {
  const Remarkable = await load(modulePath ?? "remarkable");
  const md = new Remarkable();

  const started = process.hrtime.bigint();
  const out = String(md.render(example));
  const ms = Number(process.hrtime.bigint() - started) / 1e6;

  const controls =
    String(md.render(plainDoc)) === plainWant &&
    String(md.render(bracketsDoc)) === bracketsWant &&
    String(md.render(nestedDoc)) === nestedWant;
  const leaked = (ms > 400 || out !== expected) && controls;
  const fixed = ms <= 400 && out === expected && controls;
  return { leaked: leaked, fixed: fixed, controls: controls, ms: ms, out: out };
};

const builds = process.argv.slice(2);
if (builds.length > 0) {
  for (const specifier of builds) {
    const result = await verify(specifier);
    console.log(
      specifier,
      "render(20000 nested brackets) =",
      String(result.ms) + "ms",
      "same text =",
      result.out === expected,
    );
    console.log(
      specifier,
      JSON.stringify({ leaked: result.leaked, fixed: result.fixed, controls: result.controls }),
    );
  }
}
