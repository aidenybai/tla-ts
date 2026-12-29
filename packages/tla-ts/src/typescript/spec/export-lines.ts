export interface ExportCounts {
  called: number;
  functions: number;
  effects: number;
  partlyCalled: number;
  calledOnLiterals: number;
  partlyChecked: number;
}

export const SKIPPED_EXPORT = "tla-ts calls no ";

export const getExportLines = (counts: ExportCounts, name: string) => {
  const taken = counts.called + counts.partlyCalled;
  const total = counts.functions + counts.effects;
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
        : `tla-ts checks ${counts.called} of the ${total} functions${counts.effects > 0 ? " and Effects" : ""} that ${name} exports: the lines above say ${reasons.join(", and ")}`,
  };
};
