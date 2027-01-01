import { type APIMethodInfo, CaseSensitivity, type StaticModuleResolution } from "tsrs/proto";
import { getHostPath, getRemotePath, isScriptPath } from "./remote-paths";
import { directoryExists, fileExists, readFile } from "./system";

export const ON_DISK = Symbol("on disk");

export interface FileEntries {
  files: string[];
  directories: string[];
}

export interface FileHost {
  rootPaths?: ReadonlyMap<string, string>;
  readFile: (path: string) => string | undefined | typeof ON_DISK;
  fileExists: (path: string) => boolean | typeof ON_DISK;
  directoryExists: ((path: string) => boolean) | undefined;
  realpath: ((path: string) => string) | undefined;
  getAccessibleEntries: ((directory: string) => FileEntries) | undefined;
  resolveModule:
    | ((
        name: string,
        directory: string,
        mode: number | undefined,
        building: number | undefined,
      ) => StaticModuleResolution)
    | undefined;
}

export type FileAnswer = string | boolean | FileEntries | undefined | typeof ON_DISK;
export type FileQuestion = Exclude<keyof FileHost, "resolveModule" | "rootPaths">;

export const FILE_QUESTIONS: readonly FileQuestion[] = [
  "readFile",
  "fileExists",
  "directoryExists",
  "realpath",
  "getAccessibleEntries",
];

export const RESOLVE_QUESTION = "resolveModuleName";

const DISK = { readFile, fileExists, directoryExists, getAccessibleEntries: () => undefined };

export interface ResolveQuestion {
  moduleName: string;
  containingDirectory: string;
  resolutionMode?: number;
  inProgressSnapshot?: number;
}

export interface Answers {
  answerFile: (question: FileQuestion, path: string) => FileAnswer;
  resolveModule: (question: ResolveQuestion) => StaticModuleResolution;
}

export interface Connection {
  requestText: (method: string, params: string) => string;
  requestBytes: (method: string, params: string) => Uint8Array;
}

type BytesMethod = "createSourceFile" | "getSourceFile" | "typeToTypeNode";
export type TextMethod = Exclude<keyof APIMethodInfo, BytesMethod>;

export class Session {
  private readonly open: (answers: Answers) => Connection;
  private readonly released: FinalizationRegistry<number>;
  private connection: Connection | undefined;
  private hasCases: boolean | undefined;
  private host: FileHost | undefined;
  private readonly nestedHosts: FileHost[];
  private emptyResolver: number | undefined;
  building: number | undefined;

  constructor(open: (answers: Answers) => Connection) {
    this.open = open;
    this.released = new FinalizationRegistry((snapshot) => this.ask("release", { snapshot }));
    this.connection = undefined;
    this.hasCases = undefined;
    this.host = undefined;
    this.nestedHosts = [];
    this.emptyResolver = undefined;
    this.building = undefined;
  }

  ask<Method extends TextMethod>(
    method: Method,
    params: APIMethodInfo[Method]["params"],
  ): APIMethodInfo[Method]["result"] {
    const answer = this.getConnection().requestText(method, JSON.stringify(params));
    return answer === "" ? undefined : JSON.parse(answer);
  }

  askBytes<Method extends BytesMethod>(method: Method, params: APIMethodInfo[Method]["params"]) {
    const answer = this.getConnection().requestBytes(method, JSON.stringify(params));
    return answer.length === 0 ? undefined : answer;
  }

  isCaseSensitive() {
    return (this.hasCases ??=
      this.ask("initialize", null).caseSensitivity === CaseSensitivity.Sensitive);
  }

  // HACK: tsrs's other threads still ask about an outer program's files while a nested request runs.
  runWithHost<Result>(host: FileHost | undefined, run: () => Result): Result {
    if (this.host !== undefined) return this.runWithNestedHost(host, run);
    this.host = host;
    try {
      return run();
    } finally {
      this.host = undefined;
    }
  }

  getEmptyResolver() {
    return (this.emptyResolver ??= this.ask("createModuleResolver", {
      compilerOptions: {},
      moduleResolutions: { fallback: "unresolved", entries: [] },
    }));
  }

  runInBuild<Result>(snapshot: number | undefined, run: () => Result): Result {
    const outer = this.building;
    this.building = snapshot;
    try {
      return run();
    } finally {
      this.building = outer;
    }
  }

  releaseWith(holder: object, snapshot: number) {
    this.released.register(holder, snapshot);
  }

  private getConnection() {
    return (this.connection ??= this.open({
      answerFile: (question, path) => this.answerFile(question, path),
      resolveModule: (question) =>
        this.host?.resolveModule?.(
          question.moduleName,
          question.containingDirectory,
          question.resolutionMode,
          question.inProgressSnapshot,
        ) ?? {},
    }));
  }

  private runWithNestedHost<Result>(host: FileHost | undefined, run: () => Result): Result {
    if (host === undefined) return run();
    this.nestedHosts.push(host);
    try {
      return run();
    } finally {
      this.nestedHosts.pop();
    }
  }

  private answerFile(question: FileQuestion, remotePath: string): FileAnswer {
    const path = getHostPath(remotePath);
    const host =
      this.nestedHosts.findLast((nested) => nested.rootPaths?.has(path) === true) ?? this.host;
    if (question === "realpath") {
      if (isScriptPath(remotePath)) return remotePath;
      const realpath = host?.realpath;
      return realpath === undefined ? ON_DISK : getRemotePath(realpath(path));
    }
    const ask = host?.[question];
    const answer = ask === undefined ? ON_DISK : ask(path);
    return answer === ON_DISK && isScriptPath(remotePath) ? DISK[question](path) : answer;
  }
}
