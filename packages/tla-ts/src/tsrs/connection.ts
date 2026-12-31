import { createRequire } from "node:module";
import type { serverFS } from "tsrs/fs";
import type { API } from "tsrs/sync";
import {
  type Answers,
  type Connection,
  FILE_QUESTIONS,
  type FileAnswer,
  ON_DISK,
  RESOLVE_QUESTION,
} from "./session";

interface AddonHost {
  request: (method: string, params: string) => string | Uint8Array;
}

interface Addon {
  Host: new (
    directory: string,
    callbacks: readonly string[],
    callback: (name: string, params: string) => string,
  ) => AddonHost;
}

const loadModule = createRequire(import.meta.url);

const getAddonPackages = () => {
  const name = `@tla-ts/tsrs-${process.platform}-${process.arch}`;
  return process.platform === "linux"
    ? [`${name}-gnu`, `${name}-musl`]
    : process.platform === "win32"
      ? [`${name}-msvc`]
      : [name];
};

const loadAddon = (): Addon | undefined => {
  for (const name of getAddonPackages()) {
    try {
      return loadModule(name);
    } catch {
      continue;
    }
  }
  return undefined;
};

const encodeAnswer = (answer: FileAnswer) =>
  answer === ON_DISK
    ? '{"kind":"useOS"}'
    : answer === undefined
      ? '{"kind":"missing"}'
      : JSON.stringify({ kind: "value", value: answer });

const openAddon = (addon: Addon, answers: Answers): Connection => {
  const host = new addon.Host(process.cwd(), FILE_QUESTIONS, (name, params) => {
    if (name === RESOLVE_QUESTION) return JSON.stringify(answers.resolveModule(JSON.parse(params)));
    const question = FILE_QUESTIONS.find((innerQuestion) => innerQuestion === name);
    return encodeAnswer(
      question === undefined ? ON_DISK : answers.answerFile(question, JSON.parse(params)),
    );
  });
  return {
    requestText: (method, params) => {
      const answer = host.request(method, params);
      return typeof answer === "string" ? answer : "";
    },
    requestBytes: (method, params) => {
      const answer = host.request(method, params);
      return typeof answer === "string" ? new Uint8Array() : answer;
    },
  };
};

export const openProcess = (answers: Answers): Connection => {
  const sdk: { API: typeof API } = loadModule("tsrs/sync");
  const files: { serverFS: typeof serverFS } = loadModule("tsrs/fs");
  const useOS = files.serverFS.useOS;
  const api = new sdk.API({
    cwd: process.cwd(),
    fs: Object({
      stat: useOS,
      writeFile: useOS,
      removeFile: useOS,
      ...Object.fromEntries(
        FILE_QUESTIONS.map((question) => [
          question,
          (path: string) => {
            const answer = answers.answerFile(question, path);
            return answer === ON_DISK ? useOS : answer;
          },
        ]),
      ),
    }),
  });
  // HACK: the client that the SDK keeps to itself is the one way to send a request without its objects.
  const client = Reflect.get(api, "client");
  client.registerCallback(RESOLVE_QUESTION, answers.resolveModule);
  const encoder = new TextEncoder();
  return {
    requestText: (method, params) => client.transport.requestSync(method, params),
    requestBytes: (method, params) =>
      client.transport.requestBinarySync(method, encoder.encode(params)),
  };
};

export const openConnection = (answers: Answers): Connection => {
  const addon = loadAddon();
  return addon === undefined ? openProcess(answers) : openAddon(addon, answers);
};
