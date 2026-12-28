const parse = async (label, modulePath) => {
  const loaded = await import(modulePath);
  delete process.versions.electron;
  delete process.env.ELECTRON_RUN_AS_NODE;
  process.versions.electron = "43.4.1";
  process.env.ELECTRON_RUN_AS_NODE = "1";
  process.argv = ["/path/to/Electron", "/path/to/child.js", "--verbose", "ARG"];
  const program = new loaded.Command();
  program.exitOverride().configureOutput({ writeErr() {}, writeOut() {} });
  program.argument("[input...]").option("--verbose");
  program.parse();
  console.log(label + " " + JSON.stringify({ args: program.args, opts: program.opts() }));
};

await parse("unpatched", "commander");
await parse("patched  ", "commander-electron-argv-patched");
