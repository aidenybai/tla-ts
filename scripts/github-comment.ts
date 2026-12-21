import { readFileSync } from "node:fs";

interface Failure {
  file: string;
  line: string | undefined;
  name: string | undefined;
  message: string;
}

const ANNOTATION = /^::error file=([^,]*)(?:,line=(\d+))?,title=tla-ts(?:%3A ([^:]*))?::(.*)$/;

const getDecoded = (text: string) =>
  text.replace(/%(25|0D|0A|3A|2C)/g, (_value, code: string) =>
    String.fromCharCode(Number.parseInt(code, 16)),
  );

const getFailures = (path: string) =>
  new Map(
    readFileSync(path, "utf8")
      .split("\n")
      .flatMap<[string, Failure]>((line) => {
        const annotation = ANNOTATION.exec(line);
        if (annotation === null) return [];
        const failure = {
          file: getDecoded(annotation[1]),
          line: annotation[2],
          name: annotation[3] === undefined ? undefined : getDecoded(annotation[3]),
          message: getDecoded(annotation[4]),
        };
        return [[`${failure.file}:${failure.name ?? ""}`, failure]];
      }),
  );

const getSection = (heading: string, failures: Failure[]) =>
  failures.length === 0
    ? []
    : [
        `#### ${heading}`,
        ...failures.map(
          (failure) =>
            `- ${failure.name === undefined ? `\`${failure.file}\`` : `\`${failure.name}\` at \`${failure.file}:${failure.line}\``}\n\n  \`\`\`text\n${failure.message.replace(/^/gm, "  ")}\n  \`\`\``,
        ),
      ];

const base = getFailures(process.argv[2]);
const head = getFailures(process.argv[3]);
const headStatus = process.argv[4];
const failures = [...head.entries()];
const isFinished =
  head.size === 0 ? headStatus === "0" : failures.every((entry) => entry[1].name !== undefined);
const sections = [
  ...getSection(
    "New failures",
    failures.filter((entry) => !base.has(entry[0])).map((entry) => entry[1]),
  ),
  ...getSection(
    "Still failing",
    failures.filter((entry) => base.has(entry[0])).map((entry) => entry[1]),
  ),
  ...getSection(
    "Fixed",
    isFinished
      ? [...base.entries()].filter((entry) => !head.has(entry[0])).map((entry) => entry[1])
      : [],
  ),
];
const verdict =
  head.size === 0
    ? isFinished
      ? "Everything passes on this pull request's head."
      : `The check on this pull request's head stopped with exit status ${headStatus}. See the job log for details.`
    : `${head.size} check${head.size === 1 ? "" : "s"} fail${head.size === 1 ? "s" : ""} on this pull request's head.`;
console.log(["<!-- tla-ts -->", "### tla-ts", verdict, ...sections].join("\n\n"));
