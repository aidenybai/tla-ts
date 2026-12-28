interface OptionSpec {
  flag: string;
  isRepeatable?: boolean;
}

interface ParsedOption {
  name: string;
  values: string[];
}

export interface ParsedArgs {
  options: ParsedOption[];
  positionals: string[];
  unknown: string[];
  incomplete: ParsedOption | undefined;
  has: (name: string) => boolean;
  get: (name: string) => string[] | undefined;
}

export const defineCommand = (usage: string, specs: OptionSpec[]) => {
  const arities = new Map(
    specs.map((spec) => {
      const [name, ...values] = spec.flag.split(" ");
      return [name, values.length];
    }),
  );
  const parse = (args: string[]): ParsedArgs => {
    const options: ParsedOption[] = [];
    const positionals: string[] = [];
    const unknown: string[] = [];
    for (let index = 0; index < args.length; index++) {
      const arity = arities.get(args[index]);
      if (arity === undefined) {
        (args[index].startsWith("-") ? unknown : positionals).push(args[index]);
        continue;
      }
      options.push({ name: args[index], values: args.slice(index + 1, index + 1 + arity) });
      index += arity;
    }
    return {
      options,
      positionals,
      unknown,
      incomplete: options.find((option) => option.values.length < (arities.get(option.name) ?? 0)),
      has: (name) => options.some((option) => option.name === name),
      get: (name) => options.findLast((option) => option.name === name)?.values,
    };
  };
  return {
    usage: usage.replace(
      "{options}",
      specs.map((spec) => `[${spec.flag}]${spec.isRepeatable ? "..." : ""}`).join(" "),
    ),
    parse,
  };
};

export const TLAPM_COMMAND = defineCommand("tla tlapm {options} <Module.tla|glob>...", [
  { flag: "-N" },
  { flag: "--summary" },
  { flag: "--strict" },
  { flag: "--toolbox <start> <end>" },
  { flag: "--line <num>" },
  { flag: "--printallobs" },
  { flag: "--threads <num>" },
  { flag: "--version" },
  { flag: "--config" },
  { flag: "-I <directory>", isRepeatable: true },
  { flag: "-k" },
  { flag: "--noproving" },
  { flag: "--nofp" },
  { flag: "--nofpl <start> <end>" },
  { flag: "--safefp" },
  { flag: "--cleanfp" },
  { flag: "--usefp <file>" },
  { flag: "--cache-dir <directory>" },
  { flag: "--debug <flags>", isRepeatable: true },
  { flag: "--method <methods>" },
  { flag: "--solver <command>" },
  { flag: "--smt-logic <logic>" },
  { flag: "--stretch <factor>" },
  { flag: "--noflatten" },
]);

export const SAME_NAME = "same";

export const SAME_COMMAND = defineCommand(
  `tla ${SAME_NAME} <file>:<function> <file>:<function>`,
  [],
);

export const TRANSLATE_NAME = "translate";

export const TRANSLATE_COMMAND = defineCommand(`tla ${TRANSLATE_NAME} <Spec.tla.ts>...`, []);

export const COMPILE_NAME = "compile";

export const COMPILE_COMMAND = defineCommand(
  `tla ${COMPILE_NAME} {options} [<TLC option>]... <Spec>`,
  [{ flag: "-out <file>" }],
);

export const USAGE = [
  "Usage: tla <Spec.tla|Spec.cfg|spec.ts|spec.js|glob>... [-config <Spec.cfg>] [-calls <num>] [-checkDeadlock] [-checkTypes] [-continue] [-deadlock] [-dump [<format>] <file>] [-fp <num>] [-frame] [-github] [-lncheck <final|default|off>] [-maxSetSize <num>] [-metadir <directory>] [-nowarning] [-seed <num>] [-strictThrows] [-terse] [-tool] [--trace <file>] [-view] [-workers <count|auto>]",
  `       ${TLAPM_COMMAND.usage}`,
  `       ${SAME_COMMAND.usage}`,
  `       ${TRANSLATE_COMMAND.usage}`,
  `       ${COMPILE_COMMAND.usage}`,
  "       tla [<JVM option>]... tlc2.TLC <TLC option>... <Spec>",
  "       (-cp tla2tools.jar or -Dtla-ts.tlc=1.7.4 picks the TLC to reproduce)",
  "       tla [<JVM option>]... tla2sany.xml.XMLExporter [-I <directory>]... [-o] [-t] [-r] [-u] <Module.tla>",
].join("\n");
