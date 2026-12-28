const realExit = process.exit;
const realError = console.error;
const realLog = console.log;

const run = (meow, argv, options) => {
  const messages = [];
  process.exit = (code) => {
    throw { code: code };
  };
  console.error = (...parts) => {
    messages.push(parts.join(" "));
  };
  console.log = () => {};
  process.argv = ["node", "cli"].concat(argv);
  try {
    const cli = meow({
      importMeta: { url: "file:///cli.mjs" },
      pkg: { name: "cli", version: "1.0.0" },
      ...options,
    });
    return { flags: cli.flags };
  } catch (thrown) {
    return { exit: thrown.code, stderr: messages.join(" ") };
  } finally {
    process.exit = realExit;
    console.error = realError;
    console.log = realLog;
  }
};

const flags = { yes: { type: "boolean", isRequired: true } };
const unpatched = (await import("meow")).default;
const patched = (await import("meow-required-boolean-patched")).default;
console.log("argv            " + JSON.stringify([]));
console.log("unpatched       " + JSON.stringify(run(unpatched, [], { flags: flags })));
console.log("patched         " + JSON.stringify(run(patched, [], { flags: flags })));
console.log("control given   " + JSON.stringify(run(unpatched, ["--yes"], { flags: flags })));
