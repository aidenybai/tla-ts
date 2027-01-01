import { build } from "esbuild";
import ts from "typescript";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isEngineError, watchErrors } from "#lib";

interface Call {
  name: string;
  args: readonly unknown[];
  label: string;
  started: number;
  ended: number | undefined;
  result: string | undefined;
}

interface Move {
  kind: "call" | "complete";
  index: number;
  label: string;
}

interface SearchLimit {
  depth: number;
  ms: number;
}

interface OpenRequest {
  label: string;
  effect: () => unknown;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

interface Session {
  engineError: string | undefined;
  /** How many moves had been made when a call last left no other running, before the last move. */
  idleAt: number;
  open: OpenRequest[];
  calls: Call[];
  clock: number;
  service: Record<string, (...args: readonly unknown[]) => unknown>;
}

const IO_PLUGIN = {
  name: "io",
  setup: (builder: import("esbuild").PluginBuild) => {
    builder.onResolve({ filter: /^tla-ts:io$/ }, () => ({ path: "io", namespace: "io" }));
    builder.onLoad({ filter: /.*/, namespace: "io" }, () => ({
      contents: "export const request = (label, effect) => __request(label, effect);",
    }));
  },
};

class HangError extends Error {}

const settle = async () => {
  for (let turn = 0; turn < 2; turn++) await new Promise((resolve) => setImmediate(resolve));
};

const formatResult = (kind: string, value: unknown) =>
  `${kind} ${value instanceof Error ? `${value.name}: ${value.message}` : JSON.stringify(value)}`;

const getValues = (type: ts.Type): unknown[] =>
  type.isUnion()
    ? type.types.flatMap(getValues)
    : type.isStringLiteral() || type.isNumberLiteral()
      ? [type.value]
      : [];

export const readService = (file: string) => {
  const program = ts.createProgram([file], {
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    noEmit: true,
    types: [],
    allowImportingTsExtensions: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const symbol = source && checker.getSymbolAtLocation(source);
  if (!symbol) throw new Error(`${file} exports nothing`);
  const actions: { name: string; args: unknown[] }[] = [];
  const invariants: string[] = [];
  for (const exported of checker.getExportsOfModule(symbol)) {
    const signature = checker.getTypeOfSymbol(exported).getCallSignatures()[0];
    if (checker.typeToString(signature.getReturnType()) === "boolean") {
      invariants.push(exported.name);
      continue;
    }
    const parameter = signature.parameters[0];
    if (parameter === undefined) actions.push({ name: exported.name, args: [] });
    else
      for (const value of getValues(checker.getTypeOfSymbol(parameter)))
        actions.push({ name: exported.name, args: [value] });
  }
  return { actions, invariants };
};

export const exploreService = async (directory: string, limit: SearchLimit) => {
  const sourceName = readdirSync(join(directory, "src"))[0];
  const source = join(directory, "src", sourceName);
  const standIn = join(
    directory,
    readdirSync(directory).find((name) => name.endsWith(".ts")) ?? "",
  );
  const functions = readService(source);
  const observed = (path: string) =>
    [...readFileSync(path, "utf8").matchAll(/^let (\w+)/gm)].map((match) => match[1]);
  const bundle = await build({
    stdin: {
      contents: `export * from ${JSON.stringify(source)};\nexport { __see as __service } from ${JSON.stringify(source)};\nexport { __see as __standIn } from ${JSON.stringify(standIn)};`,
      resolveDir: directory,
    },
    bundle: true,
    format: "iife",
    globalName: "__m",
    platform: "node",
    write: false,
    logLevel: "silent",
    plugins: [
      IO_PLUGIN,
      {
        name: "see",
        setup: (builder) => {
          builder.onLoad({ filter: /\.ts$/ }, (file) =>
            file.path === source || file.path === standIn
              ? {
                  loader: "ts",
                  contents: `${readFileSync(file.path, "utf8")}\nexport const __see = () => JSON.stringify([${observed(file.path).join()}]);`,
                }
              : undefined,
          );
        },
      },
    ],
  });
  const load = new Function("require", "__request", `${bundle.outputFiles[0].text}\nreturn __m;`);
  const start = (): Session => {
    const open: OpenRequest[] = [];
    const request = (label: string, effect: () => unknown) =>
      new Promise((resolve, reject) => open.push({ label, effect, resolve, reject }));
    return {
      engineError: undefined,
      idleAt: 0,
      open,
      calls: [],
      clock: 0,
      service: load(process.getBuiltinModule, request),
    };
  };
  const isIdle = (session: Session) => session.calls.every((call) => call.ended !== undefined);
  const startCall = (session: Session, index: number) => {
    const action = functions.actions[index];
    session.clock += 1;
    const call: Call = {
      ...action,
      label: `${action.name}(${action.args.map((value) => JSON.stringify(value)).join()})`,
      started: session.clock,
      ended: undefined,
      result: undefined,
    };
    session.calls.push(call);
    const finish = (kind: string) => (value: unknown) => {
      if (kind === "throws" && isEngineError(value)) session.engineError = String(value);
      call.result = formatResult(kind, value);
      call.ended = session.clock;
    };
    try {
      const returned = session.service[action.name](...action.args);
      if (returned instanceof Promise || typeof Object(returned).then === "function")
        Promise.resolve(returned).then(finish("returns"), finish("throws"));
      else finish("returns")(returned);
    } catch (error) {
      finish("throws")(error);
    }
  };
  const complete = (session: Session, index: number) => {
    session.clock += 1;
    const request = session.open.splice(index, 1)[0];
    try {
      request.resolve(request.effect());
    } catch (error) {
      request.reject(error);
    }
  };
  const replay = async (moves: readonly Move[]) => {
    const session = start();
    current = session;
    await settle();
    for (const [position, move] of moves.entries()) {
      if (move.kind === "call") startCall(session, move.index);
      else complete(session, move.index);
      await settle();
      if (isIdle(session) && position < moves.length - 1) session.idleAt = position + 1;
    }
    return session;
  };
  let current: Session | undefined;
  const catchError = (error: unknown) => {
    if (current !== undefined && isEngineError(error)) current.engineError = String(error);
  };
  process.on("uncaughtException", catchError);
  process.on("unhandledRejection", catchError);
  const sessions = new Map<string, Session>();
  const play = async (moves: readonly Move[]) => {
    const key = moves.map((move) => `${move.kind} ${move.index}`).join();
    const known = sessions.get(key) ?? (await replay(moves));
    sessions.set(key, known);
    return known;
  };
  const getVisible = (session: Session) =>
    `${session.service.__service()}${session.service.__standIn()}`;
  const findBroken = (session: Session) =>
    functions.invariants.find((name) => session.service[name]() === false);

  const runAlone = async (moves: readonly Move[], index: number) => {
    const ends: Move[][] = [];
    const visit = async (path: Move[]) => {
      const session = await play(path);
      const last = session.calls[session.calls.length - 1];
      if (last.ended !== undefined) {
        ends.push(path);
        return;
      }
      if (session.open.length === 0) throw new HangError(last.label);
      for (const [position, request] of session.open.entries())
        await visit([...path, { kind: "complete", index: position, label: request.label }]);
    };
    await visit([...moves, { kind: "call", index, label: functions.actions[index].name }]);
    return ends;
  };
  const aloneByPath = new Map<string, Promise<Move[][]>>();
  const getAlone = (moves: readonly Move[], index: number) => {
    const key = JSON.stringify([moves.map((move) => [move.kind, move.index]), index]);
    const known = aloneByPath.get(key) ?? runAlone(moves, index);
    aloneByPath.set(key, known);
    return known;
  };
  const listEnds = async (starts: readonly Move[][], index: number) => {
    const ends: Move[][] = [];
    for (const path of starts) ends.push(...(await getAlone(path, index)));
    return ends;
  };
  const probe = async (moves: readonly Move[]) => {
    const seen: string[] = [];
    for (const index of functions.actions.keys())
      for (const second of [undefined, ...functions.actions.keys()]) {
        const firsts = await getAlone(moves, index);
        const ends = second === undefined ? firsts : await listEnds(firsts, second);
        for (const end of ends) {
          const session = await play(end);
          seen.push(`${index} ${second} ${session.calls.at(-1)?.result} ${getVisible(session)}`);
        }
      }
    return [...new Set(seen)].sort().join("\n");
  };

  const judge = async (moves: readonly Move[], session: Session) => {
    const idleAt = session.idleAt;
    const before = await play(moves.slice(0, idleAt));
    const history = session.calls.slice(before.calls.length);
    const actionOf = moves
      .slice(idleAt)
      .filter((move) => move.kind === "call")
      .map((move) => move.index);
    const isOver = isIdle(session);
    const orders: Move[][] = [];
    const place = async (path: Move[], left: readonly number[]) => {
      if (left.every((index) => history[index].ended === undefined)) orders.push(path);
      for (const index of left) {
        const isBlocked = left.some(
          (other) => (history[other].ended ?? Infinity) < history[index].started,
        );
        if (isBlocked) continue;
        for (const end of await getAlone(path, actionOf[index])) {
          const result = (await play(end)).calls.at(-1)?.result;
          if (history[index].ended !== undefined && result !== history[index].result) continue;
          await place(
            end,
            left.filter((other) => other !== index),
          );
        }
      }
    };
    await place(moves.slice(0, idleAt), [...history.keys()]);
    if (orders.length === 0) return "results";
    if (!isOver) return undefined;
    const visible = getVisible(session);
    const matching: Move[][] = [];
    for (const order of orders) if (getVisible(await play(order)) === visible) matching.push(order);
    if (matching.length === 0) return "state";
    const later = await probe(moves);
    for (const order of matching) if ((await probe(order)) === later) return undefined;
    return "later calls";
  };

  const began = performance.now();
  const initial = await play([]).catch(String);
  if (typeof initial === "string") return { verdict: "error", reason: initial, depth: 1, paths: 0 };
  if (initial.engineError !== undefined)
    return { verdict: "error", reason: initial.engineError, depth: 1, paths: 0 };
  let level: Move[][] = [[]];
  let paths = 0;
  for (let depth = 1; depth <= limit.depth; depth++) {
    const next: Move[][] = [];
    const seen = new Set<string>();
    for (const moves of level) {
      if (performance.now() - began > limit.ms) return { verdict: "pass", depth, paths };
      const session = await play(moves);
      const running = session.calls.filter((call) => call.ended === undefined);
      const options: Move[] = [
        ...functions.actions.flatMap((action, index): Move[] =>
          running.filter((call) => call.name === action.name).length < 2
            ? [{ kind: "call", index, label: action.name }]
            : [],
        ),
        ...session.open.map((request, index): Move => ({
          kind: "complete",
          index,
          label: request.label,
        })),
      ];
      for (const move of options) {
        const path = [...moves, move];
        const after = await play(path);
        paths += 1;
        const broken = findBroken(after);
        const describe = () =>
          after.calls.map((call) => `${call.label} ${call.result ?? "is still running"}`);
        if (after.engineError !== undefined)
          return {
            verdict: "error",
            reason: after.engineError,
            depth: depth + 1,
            paths,
            calls: describe(),
          };
        if (broken)
          return {
            verdict: "violation",
            reason: broken,
            depth: depth + 1,
            paths,
            calls: describe(),
          };
        const hasReturned = after.calls.some((call) => call.ended === after.clock);
        const reason = hasReturned ? await judge(path, after) : undefined;
        if (reason)
          return { verdict: "violation", reason, depth: depth + 1, paths, calls: describe() };
        const key = JSON.stringify([
          after.calls.map((call) => [call.label, call.started, call.ended, call.result]),
          after.open.map((request) => request.label),
          path.map((item) => [item.kind, item.label]),
        ]);
        if (seen.has(key)) continue;
        seen.add(key);
        next.push(path);
      }
    }
    level = next;
  }
  return { verdict: "pass", depth: limit.depth + 1, paths };
};

if (import.meta.main) {
  watchErrors();
  const result = await exploreService(process.argv[2], { depth: 7, ms: 25_000 }).catch((error) => {
    if (error instanceof HangError) return { verdict: "hang", reason: error.message };
    throw error;
  });
  console.log(JSON.stringify(result));
  process.exit(0);
}
