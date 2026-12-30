import ts from "@typescript/typescript6";
import { getSignatures, resolveAlias, type ExportKinds, type SkippedKind } from "./export-kinds";
import { getPackageLines, listNames, SKIPPED_EXPORT } from "./export-lines";
import type { CalledFunction, ReachTest } from "./reached-exports";
import type { ExportedValue } from "./skipped-members";

interface KnownExports {
  kinds: ExportKinds;
  coveredDeclarations: ReadonlySet<ts.Node>;
  states: ReadonlySet<ts.Node>;
  called: readonly CalledFunction[];
  createReachTest: () => ReachTest;
}

interface SkippedExports {
  notes: string[];
  functions: number;
  effects: number;
  layers: number;
}

interface SkippedValue {
  name: string;
  declarations: readonly ts.Declaration[];
  kind: SkippedKind;
  isHidden: boolean;
}

const getSkippedReason = (value: SkippedValue, states: ReadonlySet<ts.Node>) =>
  ts.isBindingElement(value.declarations[0])
    ? "a destructuring declares it"
    : states.has(value.declarations[0])
      ? "the program can change it"
      : value.declarations[0].getSourceFile().isDeclarationFile
        ? "its code is in a package"
        : value.isHidden
          ? "its type doesn't show that it's a function"
          : "tla-ts doesn't see its code, and its export declares no type";

export const getSkippedExports = (
  checker: ts.TypeChecker,
  exported: readonly ExportedValue[],
  known: KnownExports,
): SkippedExports => {
  const kinds = known.kinds;
  const skipped = exported.flatMap((value): SkippedValue[] => {
    const symbol = resolveAlias(checker, value.symbol);
    const declarations = symbol.declarations ?? [];
    if (
      declarations.length === 0 ||
      declarations.some((node) => known.coveredDeclarations.has(node))
    ) {
      return [];
    }
    const type = checker.getTypeOfSymbol(symbol);
    if ((symbol.flags & ts.SymbolFlags.ValueModule) !== 0) {
      return checker
        .getPropertiesOfType(type)
        .some((property) => getSignatures(checker.getTypeOfSymbol(property)).length > 0)
        ? [{ name: `function of ${value.name}`, declarations, kind: "function", isHidden: false }]
        : [];
    }
    const found = kinds.getKind(type, declarations[0]);
    return found === undefined ? [] : [{ ...found, name: value.name, declarations }];
  });
  const returnsEffect = (definition: CalledFunction) =>
    definition.returned !== undefined && kinds.isEffect(definition.returned);
  const builders = known.called.filter(
    (definition) =>
      definition.returned !== undefined &&
      (kinds.isEffect(definition.returned) || kinds.isLayer(definition.returned)),
  );
  if (skipped.length === 0 && builders.length === 0) {
    return { notes: [], functions: 0, effects: 0, layers: 0 };
  }

  const isReached = known.createReachTest();
  const listed = skipped.filter((value) => !isReached(value.kind, value.declarations));
  const getNames = (kind: SkippedKind) =>
    listed.filter((value) => value.kind === kind).map((value) => value.name);
  const effects = getNames("effect");
  const layers = getNames("layer");
  const effectFunctions = getNames("effect function");
  const packages = getNames("package");
  const untyped = getNames("any");
  const others = new Map<string, string[]>();
  for (const value of listed.filter((entry) => entry.kind === "function")) {
    const reason = getSkippedReason(value, known.states);
    others.set(reason, [...(others.get(reason) ?? []), value.name]);
  }
  const returning = builders.filter((definition) => !isReached("effect", [definition.declaration]));
  const returningEffects = returning.filter(returnsEffect).map((definition) => definition.name);
  const returningLayers = returning
    .filter((definition) => !returnsEffect(definition))
    .map((definition) => definition.name);
  return {
    notes: [
      ...listNames(
        effects,
        (name) => `tla-ts runs no ${name}: it is an Effect`,
        (names) =>
          `tla-ts runs none of these ${effects.length} exports, which are Effects: ${names}`,
      ),
      ...listNames(
        layers,
        (name) => `tla-ts builds no ${name}: it is a Layer`,
        (names) =>
          `tla-ts builds none of these ${layers.length} exports, which are Layers: ${names}`,
      ),
      ...listNames(
        effectFunctions,
        (name) => `${SKIPPED_EXPORT}${name}: it returns an Effect, which tla-ts doesn't run`,
        (names) =>
          `tla-ts calls none of these ${effectFunctions.length} exports, which return Effects that it doesn't run: ${names}`,
      ),
      ...[...others].flatMap((entry) =>
        listNames(
          entry[1],
          (name) => `${SKIPPED_EXPORT}${name}: ${entry[0]}`,
          (all) =>
            `tla-ts calls none of these ${entry[1].length} exports: ${all}. For each, ${entry[0]}`,
        ),
      ),
      ...getPackageLines(packages),
      ...listNames(
        untyped,
        (name) => `tla-ts can't tell whether ${name} is a function: its type is any`,
        (names) =>
          `tla-ts can't tell which of these ${untyped.length} exports are functions, as their type is any: ${names}`,
      ),
      ...listNames(
        returningEffects,
        (name) => `tla-ts calls ${name}, but doesn't run the Effect it returns`,
        (names) =>
          `tla-ts calls these ${returningEffects.length} exports, but doesn't run the Effects they return: ${names}`,
      ),
      ...listNames(
        returningLayers,
        (name) => `tla-ts calls ${name}, but doesn't build the Layer it returns`,
        (names) =>
          `tla-ts calls these ${returningLayers.length} exports, but doesn't build the Layers they return: ${names}`,
      ),
    ],
    functions: listed.filter(
      (value) => value.kind === "function" || value.kind === "effect function",
    ).length,
    effects: effects.length,
    layers: layers.length,
  };
};
