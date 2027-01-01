import { delimiter } from "node:path";
import { isService, type JavaProperties } from "./shared";
import { getSpecArguments } from "./tlc-arguments";

export const JAVA_MAIN_CLASSES = ["tlc2.TLC", "tla2sany.xml.XMLExporter"];

const TLA_LIBRARY_PROPERTY = "-DTLA-Library=";

const TLC_VERSION_PROPERTY = "-Dtla-ts.tlc=";

export const getJavaLaunch = (args: string[]) => {
  const java: JavaProperties = { systemProperties: new Map(), libraries: [] };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    const property = /^-D([^=]*)(?:=(.*))?$/s.exec(argument);
    if (property) java.systemProperties.set(property[1], property[2] ?? "");
    if (argument === "-cp" || argument === "-classpath" || argument === "--class-path") {
      index++;
      java.classPath = args[index];
    } else if (argument === "-jar") {
      java.classPath = args[index + 1];
      return { mainClass: "tlc2.TLC", args: args.slice(index + 2), java };
    } else if (argument.startsWith(TLA_LIBRARY_PROPERTY)) {
      java.libraries.push(...argument.slice(TLA_LIBRARY_PROPERTY.length).split(delimiter));
    } else if (argument.startsWith(TLC_VERSION_PROPERTY)) {
      java.tlcVersion =
        argument.slice(TLC_VERSION_PROPERTY.length) === "1.7.4" ? "1.7.4" : "master";
    } else if (!argument.startsWith("-D") && !argument.startsWith("-X")) {
      const isLaunch = index > 0 || JAVA_MAIN_CLASSES.includes(argument);
      return isLaunch ? { mainClass: argument, args: args.slice(index + 1), java } : undefined;
    }
  }
  return undefined;
};

export const isServiceChecked = (args: string[]) => {
  if (args[0] === "tlapm") return false;
  const launch = getJavaLaunch(args);
  if (launch !== undefined && launch.mainClass !== "tlc2.TLC") return false;
  return getSpecArguments(launch?.args ?? args).some(isService);
};
