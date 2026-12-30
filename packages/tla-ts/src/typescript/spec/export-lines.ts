export interface ExportCounts {
  called: number;
  functions: number;
  effects: number;
  layers: number;
  partlyCalled: number;
  calledOnLiterals: number;
  partlyChecked: number;
}

const MAX_LISTED = 10;

const MAX_NAMED = 30;

const MOST_NAMED = 3;

export const EITHER_FORMAT = new Intl.ListFormat("en", { type: "disjunction" });

export const BOTH_FORMAT = new Intl.ListFormat("en");

export const nameSome = (names: readonly string[], count = MOST_NAMED) =>
  BOTH_FORMAT.format(
    names.length <= count ? names : [...names.slice(0, count), `${names.length - count} more`],
  );

export const SKIPPED_EXPORT = "tla-ts calls no ";

export const isLongList = (list: readonly unknown[]) => list.length > MAX_LISTED;

export const joinNames = (names: readonly string[]) =>
  names.length > MAX_NAMED ? nameSome(names, MAX_LISTED) : names.join(", ");

export const listNames = (
  names: readonly string[],
  printOne: (name: string) => string,
  printAll: (names: string) => string,
) => (isLongList(names) ? [printAll(joinNames(names))] : names.map(printOne));

export const getPackageLines = (names: readonly string[]) =>
  listNames(
    names,
    (name) =>
      `${SKIPPED_EXPORT}method of ${name}: its code is in a package, and the program gives it a function`,
    (all) =>
      `tla-ts calls no method of these ${names.length} values: ${all}. Their code is in a package, and the program gives each a function`,
  );

export const getExportLines = (counts: ExportCounts, name: string) => {
  const taken = counts.called + counts.partlyCalled;
  const total = counts.functions + counts.effects + counts.layers;
  const listed = [
    "functions",
    ...(counts.effects > 0 ? ["Effects"] : []),
    ...(counts.layers > 0 ? ["Layers"] : []),
  ];
  const reasons =
    taken === 0
      ? []
      : [
          ...(taken + counts.partlyChecked < total
            ? [
                `why it calls none of the ${counts.partlyChecked + counts.partlyCalled > 0 ? "rest" : "others"}`,
              ]
            : []),
          ...(counts.partlyChecked > 0
            ? [`which ${counts.partlyChecked} it called only in the first states of their class`]
            : []),
          ...(counts.partlyCalled > 0
            ? [`which ${counts.partlyCalled} it calls with only some parameter values`]
            : []),
          ...(counts.calledOnLiterals > 0
            ? [`which ${counts.calledOnLiterals} it calls only on the program's own literal calls`]
            : []),
        ];
  return {
    uncalled:
      taken !== 0
        ? undefined
        : counts.partlyChecked > 0
          ? `tla-ts can't check any export of ${name} in every state, for the reasons above`
          : counts.functions === 0
            ? `tla-ts can't check any export of ${name}: it calls only the functions that a module exports by name, and ${name} exports none`
            : `tla-ts can't check any export of ${name}: it calls no function that it exports, for the reasons above`,
    skipped:
      reasons.length === 0
        ? undefined
        : `tla-ts checks ${counts.called} of the ${total} ${BOTH_FORMAT.format(listed)} that ${name} exports: the lines above say ${reasons.join(", and ")}`,
  };
};
