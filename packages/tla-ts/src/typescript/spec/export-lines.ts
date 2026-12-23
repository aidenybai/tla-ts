export interface ExportCounts {
  called: number;
  functions: number;
  calledOnLiterals: number;
  /** Methods of a class that a check left out at its limit, which it called only in the first of them. */
  partlyChecked: number;
}

export const SKIPPED_EXPORT = "tla-ts calls no ";

export const getExportLines = (counts: ExportCounts, name: string) => {
  const reasons =
    counts.called === 0
      ? []
      : [
          ...(counts.called + counts.partlyChecked < counts.functions
            ? [`why it calls none of the ${counts.partlyChecked > 0 ? "rest" : "others"}`]
            : []),
          ...(counts.partlyChecked > 0
            ? [`which ${counts.partlyChecked} it called only in the first states of their class`]
            : []),
          ...(counts.calledOnLiterals > 0
            ? [`which ${counts.calledOnLiterals} it calls only on the program's own literal calls`]
            : []),
        ];
  return {
    uncalled:
      counts.called !== 0
        ? undefined
        : counts.partlyChecked > 0
          ? `tla-ts can't check any export of ${name} in every state, for the reasons above`
          : counts.functions === 0
            ? `tla-ts can't check any export of ${name}: it calls only the functions that a module exports by name, and ${name} exports none`
            : `tla-ts can't check any export of ${name}: it calls no function that it exports, for the reasons above`,
    skipped:
      reasons.length === 0
        ? undefined
        : `tla-ts checks ${counts.called} of the ${counts.functions} functions that ${name} exports: the lines above say ${reasons.join(", and ")}`,
  };
};
