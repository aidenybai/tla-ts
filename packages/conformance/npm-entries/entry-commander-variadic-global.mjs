const parse = async (modulePath, argv) => {
  const loaded = await import(modulePath);
  const program = new loaded.Command();
  program.exitOverride().configureOutput({ writeErr() {}, writeOut() {} });
  program.option("-o, --output <dir>");
  program.option("-g, --global");
  let result = null;
  const sub = program.command("debug");
  sub.option("-a, --animals <list...>");
  sub.option("-b <value>");
  sub.argument("[files...]");
  sub.action((files, options) => {
    result = {
      animals: options.animals,
      value: options.b,
      files: files,
      output: program.opts().output,
      global: program.opts().global,
    };
  });
  program.parse(argv, { from: "user" });
  return result;
};

const argv = ["debug", "-a", "cat", "dog", "-o", "/out", "f1", "--", "f2"];
console.log("argv            " + JSON.stringify(argv));
console.log("unpatched       " + JSON.stringify(await parse("commander", argv)));
console.log(
  "patched         " + JSON.stringify(await parse("commander-variadic-global-patched", argv)),
);
