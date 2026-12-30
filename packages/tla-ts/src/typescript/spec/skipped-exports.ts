import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { SKIPPED_EXPORT } from "./export-lines";
import { getReachedDeclarations, getTopLevelNames, type ReachRoot } from "./reached-exports";
import { MAX_LISTED, nameSome, type ExportedValue } from "./skipped-members";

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
  isHidden: boolean;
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

const getLoadedValues = (written: ts.Expression): ts.Expression[] => {
  const node = skipCasts(written);
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(getLoadedValues);
  if (ts.isSpreadElement(node)) return getLoadedValues(node.expression);
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.flatMap((property) =>
      ts.isPropertyAssignment(property)
        ? getLoadedValues(property.initializer)
        : ts.isSpreadAssignment(property)
          ? getLoadedValues(property.expression)
          : [],
    );
  }
  return ts.isIdentifier(node) || ts.isFunctionLike(node) ? [] : [node];
};

const getSkippedReason = (value: SkippedValue, states: ReadonlySet<ts.Node>) =>
  ts.isBindingElement(value.declarations[0])
    ? "a destructuring declares it"
    : states.has(value.declarations[0])
      ? "the program can change it"
      : value.isHidden
        ? "its type doesn't show that it's a function"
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
  const getKind = (declared: ts.Type): SkippedValue["kind"] | undefined => {
    const type = checker.getNonNullableType(declared);
    const signatures = getSignatures(type);
    if (signatures.length > 0) {
      return signatures.some((signature) => isEffect(signature.getReturnType()))
        ? "effect function"
        : "function";
    }
    return type.getConstructSignatures().length === 0 && isEffect(type) ? "effect" : undefined;
  };
  const getHiddenType = (declaration: ts.Node) => {
    if (!ts.isVariableDeclaration(declaration) || declaration.initializer === undefined) {
      return undefined;
    }
    const written = skipCasts(declaration.initializer);
    return declaration.type === undefined && written === declaration.initializer
      ? undefined
      : checker.getTypeAtLocation(written);
  };
  const isBuilder = (node: ts.Node) => {
    const type = checker.getTypeAtLocation(node);
    if (buildsEffect(type)) return true;
    const hidden = getSignatures(type).length === 0 ? getHiddenType(node) : undefined;
    return hidden !== undefined && buildsEffect(hidden);
  };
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
    const declaredKind = getKind(checker.getTypeOfSymbol(symbol));
    const hidden = declaredKind === undefined ? getHiddenType(declarations[0]) : undefined;
    const kind = hidden === undefined ? declaredKind : getKind(hidden);
    if (kind !== undefined) {
      skipped.push({ name: value.name, declarations, kind, isHidden: hidden !== undefined });
    }
  }
  const returnsEffect = (definition: CalledFunction) =>
    definition.returned !== undefined && isEffect(definition.returned);
  const builders = known.called.filter(returnsEffect);
  if (skipped.length === 0 && builders.length === 0) return { notes: [], functions: 0, effects: 0 };

  const runners: ReachRoot[] = [];
  const callers: ReachRoot[] = [];
  for (const definition of known.called) {
    const parent = definition.declaration.parent;
    const node = ts.isClassLike(parent) ? parent : definition.declaration;
    if (returnsEffect(definition)) callers.push({ node, isSkipped: isGeneratorExpression });
    else runners.push({ node, isSkipped: () => false });
  }
  for (const statement of [...files].flatMap((file) => [...file.statements])) {
    if (!ts.isVariableStatement(statement) && !ts.isDeclarationStatement(statement)) {
      runners.push({ node: statement, isSkipped: isUncalledFunction });
      continue;
    }
    const declarations = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations
      : ts.isExportAssignment(statement)
        ? [statement]
        : [];
    for (const declaration of declarations) {
      const written = ts.isExportAssignment(declaration)
        ? declaration.expression
        : declaration.initializer;
      if (written === undefined) continue;
      for (const node of getLoadedValues(written)) {
        const isWhole =
          skipCasts(written) === node &&
          ts.isVariableDeclaration(declaration) &&
          ts.isIdentifier(declaration.name);
        if (isBuilder(isWhole ? declaration : node)) {
          callers.push({ node, isSkipped: ts.isFunctionLike });
        } else {
          runners.push({ node, isSkipped: isUncalledFunction });
        }
      }
    }
  }
  const names = new Set([
    ...[...files].flatMap(getTopLevelNames),
    ...builders.flatMap((definition) => {
      const name = ts.isClassElement(definition.declaration)
        ? definition.declaration.name
        : undefined;
      return name !== undefined && "text" in name ? name.text : [];
    }),
  ]);
  const run = getReachedDeclarations(checker, known.getSymbol, files, names, runners, new Set());
  const reached = getReachedDeclarations(checker, known.getSymbol, files, names, callers, run);
  const isListed = (value: SkippedValue) =>
    !value.declarations.some((node) => (value.kind === "effect" ? run : reached).has(node));

  const effects: string[] = [];
  const effectFunctions: string[] = [];
  const others = new Map<string, string[]>();
  for (const value of skipped.filter(isListed)) {
    if (value.kind === "effect") effects.push(value.name);
    else if (value.kind === "effect function") effectFunctions.push(value.name);
    else {
      const reason = getSkippedReason(value, known.states);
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
      ? [printAll(names.length > MAX_NAMED ? nameSome(names, MAX_LISTED) : names.join(", "))]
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
      ...[...others].flatMap((entry) =>
        list(
          entry[1],
          (name) => `${SKIPPED_EXPORT}${name}: ${entry[0]}`,
          (all) =>
            `tla-ts calls none of these ${entry[1].length} exports: ${all}. For each, ${entry[0]}`,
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
