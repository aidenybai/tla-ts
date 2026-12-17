const plainDoc = '# T\n\n- a\n- b\n\n[l](/u "t") and *e*\n';
const plainWant =
  '<h1>T</h1>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n<p><a href="/u" title="t">l</a> and <em>e</em></p>\n';
const tableDoc = "| a | b |\n|---|---|\n| 1 | 2 |\n";
const tableWant =
  "<table>\n<thead>\n<tr><th>a</th><th>b</th></tr>\n</thead>\n<tbody>\n<tr><td>1</td><td>2</td></tr>\n</tbody>\n</table>\n";
const evenDoc = "| a | b |\n|---|---|\n| x \\\\| y |\n";
const evenWant =
  "<table>\n<thead>\n<tr><th>a</th><th>b</th></tr>\n</thead>\n<tbody>\n<tr><td>x \\</td><td>y</td></tr>\n</tbody>\n</table>\n";

const example = "| a | b |\n|---|---|\n| x \\| y | z |";
const expected =
  "<table>\n<thead>\n<tr><th>a</th><th>b</th></tr>\n</thead>\n<tbody>\n<tr><td>x | y</td><td>z</td></tr>\n</tbody>\n</table>\n";
const leakedMarkup =
  "<table>\n<thead>\n<tr><th>a</th><th>b</th></tr>\n</thead>\n<tbody>\n<tr><td>x \\</td><td>y</td><td>z</td></tr>\n</tbody>\n</table>\n";

const load = async (specifier) => {
  const loaded = await import(
    specifier.startsWith(".") ? new URL(specifier, "file://" + process.cwd() + "/").href : specifier
  );
  return loaded.Remarkable ?? loaded.default?.Remarkable ?? loaded.default;
};

export const verify = async (modulePath) => {
  const Remarkable = await load(modulePath);
  const md = new Remarkable();

  const out = String(md.render(example));
  const controls =
    String(md.render(plainDoc)) === plainWant &&
    String(md.render(tableDoc)) === tableWant &&
    String(md.render(evenDoc)) === evenWant;
  const leaked = out === leakedMarkup && controls;
  const fixed = out === expected && controls;
  return { leaked: leaked, fixed: fixed, controls: controls, out: out };
};

const builds = process.argv.slice(2);
if (builds.length > 0) {
  for (const specifier of builds) {
    const result = await verify(specifier);
    console.log(specifier, JSON.stringify(result.out));
    console.log(
      specifier,
      JSON.stringify({ leaked: result.leaked, fixed: result.fixed, controls: result.controls }),
    );
  }
}
