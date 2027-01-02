import { getTlcVersion } from "../tlc/version";
import { getJavaLaunch, JAVA_MAIN_CLASSES } from "./java-launch";
import { getOverriddenModules, getToolsJar, reportErrors } from "./shared";
import { type HeldOutput, streamWorkerOutput } from "./held-output";
import { COMPILE_NAME, SAME_NAME, TRANSLATE_NAME } from "./options";
import { checkSpecs } from "./tlc";

const run = async (args: string[], held: HeldOutput | undefined) => {
  if (args[0] === "tlapm") {
    streamWorkerOutput();
    return reportErrors(async () => (await import("./tlapm")).runTlapm(args.slice(1)));
  }
  if (args[0] === SAME_NAME) {
    streamWorkerOutput();
    return reportErrors(async () => (await import("./same")).runSame(args.slice(1)));
  }
  if (args[0] === TRANSLATE_NAME) {
    return reportErrors(async () => (await import("./translate")).runTranslate(args.slice(1)));
  }
  if (args[0] === COMPILE_NAME) {
    return reportErrors(async () => (await import("./compile")).runCompile(args.slice(1)));
  }
  const launch = getJavaLaunch(args);
  if (launch === undefined) {
    return checkSpecs(args, { systemProperties: new Map(), libraries: [] }, held);
  }
  launch.java.tlcVersion ??= getTlcVersion(getToolsJar(launch.java));
  if (launch.mainClass === "tlc2.TLC") {
    return checkSpecs(
      launch.args,
      { ...launch.java, overriddenModules: getOverriddenModules(launch.java) },
      held,
    );
  }
  if (launch.mainClass === "tla2sany.xml.XMLExporter") {
    streamWorkerOutput();
    const exporter = await import("./xml-exporter");
    return reportErrors(() =>
      launch.java.tlcVersion === "1.7.4"
        ? exporter.exportXml174(launch.args, launch.java)
        : exporter.exportXml(launch.args, launch.java),
    );
  }
  console.error(
    `Error: tla-ts runs the Java classes ${JAVA_MAIN_CLASSES.join(" and ")}, not ${launch.mainClass}.`,
  );
  return 1;
};

export const runCli = async (held?: HeldOutput) => {
  process.exitCode = await run(process.argv.slice(2), held);
};
