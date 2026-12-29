import ts from "@typescript/typescript6";
import { getAnyFunction, getPassedParameters, skipCasts } from "../context";
import { type MemberTest, readMemberTests, readPassedParameters } from "./guards";

type SymbolReader = (node: ts.Node) => ts.Symbol | undefined;

interface OwnLookup {
  test: MemberTest;
  index: number;
  parameter: ts.Symbol | undefined;
}

interface PassedOn {
  parameter: ts.Symbol | undefined;
  target: ts.Symbol;
  helper: ts.SignatureDeclaration;
  body: ts.ConciseBody;
  name: string;
}

interface FunctionLookups {
  own: OwnLookup[];
  passed: PassedOn[];
}

export interface ParameterLookup extends OwnLookup {
  scope: ts.SignatureDeclaration;
  helper: string | undefined;
}

const getCopied = (declaration: ts.Declaration | undefined) => {
  if (
    declaration === undefined ||
    !ts.isVariableDeclaration(declaration) ||
    declaration.initializer === undefined ||
    (declaration.parent.flags & ts.NodeFlags.Const) === 0
  ) {
    return undefined;
  }
  const copied = skipCasts(declaration.initializer);
  return ts.isIdentifier(copied) ? copied : undefined;
};

export const createParameterLookups = (
  getSymbol: SymbolReader,
  getTopLevelDeclaration: (symbol: ts.Symbol | undefined) => ts.Declaration | undefined,
) => {
  const readFunctions = new Map<ts.Node, FunctionLookups>();
  const getOriginal = (identifier: ts.Identifier) => {
    const seen = new Set<ts.Symbol>();
    let symbol = getSymbol(identifier);
    while (symbol !== undefined && !seen.has(symbol)) {
      seen.add(symbol);
      const copied = getCopied(symbol.valueDeclaration);
      if (copied === undefined) return symbol;
      symbol = getSymbol(copied);
    }
    return undefined;
  };
  const getPassedOn = (
    parameter: ts.Identifier,
    callee: ts.Identifier,
    index: number,
  ): PassedOn[] => {
    const helper = getAnyFunction(getTopLevelDeclaration(getSymbol(callee)));
    const taken = helper === undefined ? undefined : getPassedParameters(helper).at(index);
    const target =
      taken === undefined || taken.dotDotDotToken !== undefined || !ts.isIdentifier(taken.name)
        ? undefined
        : getSymbol(taken.name);
    return helper?.body === undefined || target === undefined
      ? []
      : [
          {
            parameter: getOriginal(parameter),
            target,
            helper,
            body: helper.body,
            name: callee.text,
          },
        ];
  };
  const readFunction = (node: ts.SignatureDeclaration, body: ts.ConciseBody) => {
    const known = readFunctions.get(body);
    if (known !== undefined) return known;
    const names = getPassedParameters(node).map((parameter) => parameter.name.getText());
    const read: FunctionLookups = {
      own: readMemberTests(body, names).map((test, index) => ({
        test,
        index,
        parameter: getOriginal(test.parameter),
      })),
      passed: readPassedParameters(body, names).flatMap((passed) =>
        getPassedOn(passed.parameter, passed.callee, passed.index),
      ),
    };
    readFunctions.set(body, read);
    return read;
  };
  const findInHelpers = (read: FunctionLookups, parameter: ts.Symbol): ParameterLookup[] => {
    const seen = new Set([parameter]);
    const pending = [{ read, symbol: parameter }];
    const found: ParameterLookup[] = [];
    for (const current of pending) {
      for (const passed of current.read.passed) {
        if (passed.parameter !== current.symbol || seen.has(passed.target)) continue;
        seen.add(passed.target);
        const next = readFunction(passed.helper, passed.body);
        pending.push({ read: next, symbol: passed.target });
        for (const lookup of next.own) {
          if (lookup.parameter !== passed.target) continue;
          found.push({ ...lookup, parameter, scope: passed.helper, helper: passed.name });
        }
      }
    }
    return found;
  };
  return (node: ts.SignatureDeclaration, body: ts.ConciseBody): ParameterLookup[] => {
    const read = readFunction(node, body);
    return [
      ...read.own.map((lookup) => ({ ...lookup, scope: node, helper: undefined })),
      ...getPassedParameters(node).flatMap((taken) => {
        const symbol = ts.isIdentifier(taken.name) ? getSymbol(taken.name) : undefined;
        return symbol === undefined ? [] : findInHelpers(read, symbol);
      }),
    ];
  };
};
