const plainDoc = '# T\n\n- a\n- b\n\n[l](/u "t") and *e*\n';
const plainWant =
  '<h1>T</h1>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n<p><a href="/u" title="t">l</a> and <em>e</em></p>\n';
const quoteDoc = '> a\n> b\n\n- x\n- y\n\n[l](/u "t")\n';
const quoteWant =
  '<blockquote>\n<p>a\nb</p>\n</blockquote>\n<ul>\n<li>x</li>\n<li>y</li>\n</ul>\n<p><a href="/u" title="t">l</a></p>\n';
const shallowDoc = ">".repeat(300) + " a";

const example = ">".repeat(5000) + " a";

const load = async (specifier) => {
  const loaded = await import(
    specifier.startsWith(".") ? new URL(specifier, "file://" + process.cwd() + "/").href : specifier
  );
  return loaded.marked ?? loaded.default?.marked ?? loaded.default;
};

export const verify = async (modulePath) => {
  const marked = await load(modulePath ?? "marked");

  let out = "";
  let overflow = "";
  try {
    out = String(marked.parse(example, { async: false }));
  } catch (error) {
    overflow = error.constructor.name + ": " + error.message.split("\n")[0];
  }

  const opens = (out.match(/<blockquote>/g) || []).length;
  const shallow = String(marked.parse(shallowDoc, { async: false }));
  const shallowOpens = (shallow.match(/<blockquote>/g) || []).length;

  const controls =
    String(marked.parse(plainDoc, { async: false })) === plainWant &&
    String(marked.parse(quoteDoc, { async: false })) === quoteWant &&
    shallowOpens === 300;
  const leaked = overflow !== "" && controls;
  const fixed =
    overflow === "" &&
    opens > 0 &&
    out.indexOf("&gt;") !== -1 &&
    out.indexOf("<blockquote>\n") === 0 &&
    controls;
  return { leaked: leaked, fixed: fixed, controls: controls, overflow: overflow, out: out };
};

const builds = process.argv.slice(2);
if (builds.length > 0) {
  for (const specifier of builds) {
    const result = await verify(specifier);
    console.log(
      specifier,
      "render(5000 nested quotes) =",
      result.overflow === "" ? "html of length " + result.out.length : result.overflow,
    );
    console.log(
      specifier,
      JSON.stringify({ leaked: result.leaked, fixed: result.fixed, controls: result.controls }),
    );
  }
}
