import ts from "@typescript/typescript6";
import { SKIPPED_EXPORT } from "./export-lines";
import { getReachedDeclarations, type ReachRoot } from "./reached-exports";
import { formatFirst, MAX_LISTED, type ExportedValue } from "./skipped-members";

interface CalledFunction {
  name: string;
  declaration: ts.Node;
  returned: ts.Type | undefined;
}

interface KnownExports {
  getSymbol: (node: ts.Node) => ts.Symbol | undefined;
  coveredDeclarations: ReadonlySet<ts.Node>;
  states: ReadonlySet<ts.Node>;
  called: readonly CalledFunction[];
}

interface SkippedExports {
  notes: string[];
  functions: number;
  effects: number;
}

interface SkippedValue {
  name: string;
  declarations: readonly ts.Declaration[];
  kind: "effect" | "effect function" | "function";
}

const EFFECT_PROPERTY = /^(~effect\/Effect|__@EffectTypeId@\d+)$/;

const LAYER_PROPERTY = /^(~effect\/Layer|__@LayerTypeId@\d+)$/;

const DATA_PROPERTY = /^(stack|~effect\/Context\/Service|__@TagTypeId@\d+)$/;

const RESULT_TAG = /^(None|Some|Left|Right|Success|Failure)$/;

const MAX_NAMED = 30;

const getSignatures = (type: ts.Type) =>
  (type.isUnion() ? type.types : [type]).flatMap((member) => member.getCallSignatures());

const isUncalledFunction = (node: ts.Node) => {
  if (!ts.isFunctionLike(node)) return false;
  const user = ts.findAncestor(node.parent, (parent) => !ts.isParenthesizedExpression(parent));
  return user === undefined || !ts.isCallOrNewExpression(user);
};

const isGeneratorExpression = (node: ts.Node) =>
  ts.isFunctionExpression(node) && node.asteriskToken !== undefined;

const getSkippedReason = (declaration: ts.Declaration, states: ReadonlySet<ts.Node>) =>
  ts.isBindingElement(declaration)
    ? "a destructuring declares it"
    : states.has(declaration)
      ? "the program can change it"
      : "tla-ts doesn't see its code, and its export declares no type";

export const getSkippedExports = (
  checker: ts.TypeChecker,
  exported: readonly ExportedValue[],
  known: KnownExports,
): SkippedExports => {
  const hasProperty = (type: ts.Type, name: RegExp): boolean =>
    type.isUnion()
      ? type.types.some((member) => hasProperty(member, name))
      : checker.getPropertiesOfType(type).some((property) => name.test(property.name));
  const isResult = (type: ts.Type) => {
    const tag = checker.getPropertyOfType(type, "_tag");
    const tagType = tag && checker.getTypeOfSymbol(tag);
    return tagType?.isStringLiteral() === true && RESULT_TAG.test(tagType.value);
  };
  const isEffect = (type: ts.Type): boolean =>
    type.isUnion()
      ? type.types.some(isEffect)
      : hasProperty(type, EFFECT_PROPERTY) && !hasProperty(type, DATA_PROPERTY) && !isResult(type);
  const buildsEffect = (type: ts.Type) =>
    isEffect(type) ||
    hasProperty(type, LAYER_PROPERTY) ||
    getSignatures(type).some((signature) => isEffect(signature.getReturnType()));
  const files = new Set<ts.SourceFile>();
  const skipped: SkippedValue[] = [];
  for (const value of exported) {
    const symbol =
      (value.symbol.flags & ts.SymbolFlags.Alias) === 0
        ? value.symbol
        : checker.getAliasedSymbol(value.symbol);
    const declarations = symbol.declarations ?? [];
    for (const declaration of declarations) files.add(declaration.getSourceFile());
    if (
      declarations.length === 0 ||
      declarations.some((node) => known.coveredDeclarations.has(node))
    ) {
      continue;
    }
    const type = checker.getNonNullableType(checker.getTypeOfSymbol(symbol));
    const signatures = getSignatures(type);
    if (signatures.length > 0) {
      const isBuilder = signatures.some((signature) => isEffect(signature.getReturnType()));
      skipped.push({
        name: value.name,
        declarations,
        kind: isBuilder ? "effect function" : "function",
      });
    } else if (type.getConstructSignatures().length === 0 && isEffect(type)) {
      skipped.push({ name: value.name, declarations, kind: "effect" });
    }
  }
  const isBuilder = (definition: CalledFunction) =>
    definition.returned !== undefined && isEffect(definition.returned);
  const builders = known.called.filter(isBuilder);
  if (skipped.length === 0 && builders.length === 0) return { notes: [], functions: 0, effects: 0 };

  const runners: ReachRoot[] = [];
  const callers: ReachRoot[] = [];
  for (const definition of known.called) {
    const parent = definition.declaration.parent;
    const node = ts.isClassLike(parent) ? parent : definition.declaration;
    if (isBuilder(definition)) callers.push({ node, isSkipped: isGeneratorExpression });
    else runners.push({ node, isSkipped: () => false });
  }
  for (const statement of [...files].flatMap((file) => [...file.statements])) {
    if (!ts.isVariableStatement(statement) && !ts.isDeclarationStatement(statement)) {
      runners.push({ node: statement, isSkipped: isUncalledFunction });
      continue;
    }
    const values = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.flatMap((node) => node.initializer ?? [])
      : ts.isExportAssignment(statement)
        ? [statement.expression]
        : [];
    for (const node of values) {
      if (ts.isIdentifier(node)) continue;
      if (buildsEffect(checker.getTypeAtLocation(node))) {
        callers.push({ node, isSkipped: ts.isFunctionLike });
      } else {
        runners.push({ node, isSkipped: isUncalledFunction });
      }
    }
  }
  const run = getReachedDeclarations(checker, known.getSymbol, files, runners);
  const reached = getReachedDeclarations(checker, known.getSymbol, files, [...runners, ...callers]);
  const isListed = (value: SkippedValue) =>
    !value.declarations.some((node) => (value.kind === "effect" ? run : reached).has(node));

  const effects: string[] = [];
  const effectFunctions: string[] = [];
  const others = new Map<string, string[]>();
  for (const value of skipped.filter(isListed)) {
    if (value.kind === "effect") effects.push(value.name);
    else if (value.kind === "effect function") effectFunctions.push(value.name);
    else {
      const reason = getSkippedReason(value.declarations[0], known.states);
      others.set(reason, [...(others.get(reason) ?? []), value.name]);
    }
  }
  const returning = builders
    .filter((definition) => !run.has(definition.declaration))
    .map((definition) => definition.name);
  const list = (
    names: readonly string[],
    printOne: (name: string) => string,
    printAll: (names: string) => string,
  ) =>
    names.length > MAX_LISTED
      ? [printAll(names.length > MAX_NAMED ? formatFirst(names, MAX_LISTED) : names.join(", "))]
      : names.map(printOne);
  return {
    notes: [
      ...list(
        effects,
        (name) => `tla-ts runs no ${name}: it is an Effect`,
        (names) =>
          `tla-ts runs none of these ${effects.length} exports, which are Effects: ${names}`,
      ),
      ...list(
        effectFunctions,
        (name) => `${SKIPPED_EXPORT}${name}: it returns an Effect, which tla-ts doesn't run`,
        (names) =>
          `tla-ts calls none of these ${effectFunctions.length} exports, which return Effects that it doesn't run: ${names}`,
      ),
      ...[...others].flatMap(([reason, names]) =>
        list(
          names,
          (name) => `${SKIPPED_EXPORT}${name}: ${reason}`,
          (all) =>
            `tla-ts calls none of these ${names.length} exports: ${all}. For each, ${reason}`,
        ),
      ),
      ...list(
        returning,
        (name) => `tla-ts calls ${name}, but doesn't run the Effect it returns`,
        (names) =>
          `tla-ts calls these ${returning.length} exports, but doesn't run the Effects they return: ${names}`,
      ),
    ],
    functions: skipped.filter((value) => value.kind !== "effect" && isListed(value)).length,
    effects: effects.length,
  };
};
