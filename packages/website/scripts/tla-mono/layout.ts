import { FontBuildError } from "../../src/lib/errors";
import { packWords } from "./sfnt";

export type Coverage = readonly number[];

type Word = number | Coverage;

interface Lookup {
  type: number;
  flags: number;
  filterSet: number | undefined;
  subtables: Word[][];
}

export interface Layout {
  lookups: Lookup[];
  filterSets: Coverage[];
  features: number[];
}

export interface Skip {
  flags: number;
  filterSet?: number;
}

interface NestedLookup {
  position: number;
  lookup: number;
}

export interface ContextRule {
  before?: Coverage;
  input: readonly Coverage[];
  after?: readonly Coverage[];
  apply?: readonly NestedLookup[];
}

const SINGLE = 1;
const MULTIPLE = 2;
const CONTEXT = 6;
const REVERSE = 8;
const MAX_OFFSET = 0xffff;

export const SKIP_NOTHING: Skip = { flags: 0 };
export const SKIP_BASES: Skip = { flags: 0x02 };
export const SKIP_MARKS: Skip = { flags: 0x08 };

export const createLayout = (): Layout => ({ lookups: [], filterSets: [], features: [] });

export const skipOtherMarks = (layout: Layout, marks: Coverage, base: Skip): Skip => ({
  flags: base.flags | 0x10,
  filterSet: layout.filterSets.push(marks) - 1,
});

const addLookup = (layout: Layout, type: number, skip: Skip, subtables: Word[][]) =>
  layout.lookups.push({ type, flags: skip.flags, filterSet: skip.filterSet, subtables }) - 1;

export const addReplacement = (layout: Layout, replaced: Coverage, replacements: Coverage) => {
  const targets = new Map(
    replaced.map((glyph, index) => [
      glyph,
      replacements.length === 1 ? replacements[0] : replacements[index],
    ]),
  );
  const sources = [...targets.keys()].sort((left, right) => left - right);
  const shifts = new Set(sources.map((glyph) => ((targets.get(glyph) ?? 0) - glyph) & 0xffff));
  return addLookup(layout, SINGLE, SKIP_NOTHING, [
    shifts.size === 1
      ? [1, sources, ...shifts]
      : [2, sources, sources.length, ...sources.map((glyph) => targets.get(glyph) ?? 0)],
  ]);
};

export const addExpansion = (layout: Layout, expansions: ReadonlyMap<number, number[]>) => {
  const sources = [...expansions.keys()].sort((left, right) => left - right);
  const offsets: number[] = [];
  const sequences: number[] = [];
  for (const glyph of sources) {
    const sequence = expansions.get(glyph) ?? [];
    offsets.push(2 * (3 + sources.length + sequences.length));
    sequences.push(sequence.length, ...sequence);
  }
  return addLookup(layout, MULTIPLE, SKIP_NOTHING, [
    [1, sources, sources.length, ...offsets, ...sequences],
  ]);
};

export const addRules = (layout: Layout, skip: Skip, rules: readonly ContextRule[]) =>
  addLookup(
    layout,
    CONTEXT,
    skip,
    rules.map((rule) => {
      const before = rule.before === undefined ? [] : [rule.before];
      const after = rule.after ?? [];
      const apply = rule.apply ?? [];
      return [
        3,
        before.length,
        ...before,
        rule.input.length,
        ...rule.input,
        after.length,
        ...after,
        apply.length,
        ...apply.flatMap((nested) => [nested.position, nested.lookup]),
      ];
    }),
  );

export interface BackwardRule {
  before?: Coverage;
  from: Coverage;
  to: Coverage;
  after: Coverage;
}

export const addBackwardRules = (layout: Layout, skip: Skip, rules: readonly BackwardRule[]) =>
  addLookup(
    layout,
    REVERSE,
    skip,
    rules.map((rule) => {
      const before = rule.before === undefined ? [] : [rule.before];
      const pairs = rule.from
        .map((glyph, index) => [glyph, rule.to[index]])
        .sort((left, right) => left[0] - right[0]);
      return [
        1,
        rule.from,
        before.length,
        ...before,
        1,
        rule.after,
        pairs.length,
        ...pairs.map((pair) => pair[1]),
      ];
    }),
  );

const encodeCoverage = (glyphs: Coverage) => {
  const sorted = [...new Set(glyphs)].sort((left, right) => left - right);
  const ranges: number[][] = [];
  for (let index = 0; index < sorted.length; index++) {
    const last = ranges.at(-1);
    if (last?.[1] === sorted[index] - 1) last[1] = sorted[index];
    else ranges.push([sorted[index], sorted[index], index]);
  }
  return ranges.length * 3 < sorted.length
    ? packWords([2, ranges.length, ...ranges.flat()])
    : packWords([1, sorted.length, ...sorted]);
};

const checkOffset = (offset: number) => {
  if (offset > MAX_OFFSET) throw new FontBuildError(`A layout offset of ${offset} needs 16 bits.`);
  return offset;
};

const encodeLookup = (lookup: Lookup) => {
  const headerLength = 2 * (3 + lookup.subtables.length + (lookup.filterSet === undefined ? 0 : 1));
  const starts: number[] = [];
  let end = headerLength;
  for (const subtable of lookup.subtables) {
    starts.push(checkOffset(end));
    end += 2 * subtable.length;
  }
  const coverageOffsets = new Map<string, number>();
  const coverages: Buffer[] = [];
  const getCoverageOffset = (glyphs: Coverage) => {
    const encoded = encodeCoverage(glyphs);
    const key = encoded.toString("latin1");
    const known = coverageOffsets.get(key);
    if (known !== undefined) return known;
    const offset = end;
    coverageOffsets.set(key, offset);
    coverages.push(encoded);
    end += encoded.length;
    return offset;
  };
  const subtables = lookup.subtables.map((subtable, index) =>
    packWords(
      subtable.map((word) =>
        typeof word === "number" ? word : checkOffset(getCoverageOffset(word) - starts[index]),
      ),
    ),
  );
  return Buffer.concat([
    packWords([
      lookup.type,
      lookup.flags,
      starts.length,
      ...starts,
      ...(lookup.filterSet === undefined ? [] : [lookup.filterSet]),
    ]),
    ...subtables,
    ...coverages,
  ]);
};

const packTag = (tag: string) => [...Buffer.from(tag, "latin1")];

export const encodeSubstitutions = (layout: Layout) => {
  const language = packWords([4, 0, 0, 0xffff, 1, 0]);
  const scripts = Buffer.concat([
    packWords([2]),
    Buffer.from([...packTag("DFLT"), 0, 14, ...packTag("latn"), 0, 14]),
    language,
  ]);
  const features = Buffer.concat([
    packWords([1]),
    Buffer.from([...packTag("calt"), 0, 8]),
    packWords([0, layout.features.length, ...layout.features]),
  ]);
  const lookups = layout.lookups.map(encodeLookup);
  const offsets: number[] = [];
  let end = 2 * (1 + lookups.length);
  for (const lookup of lookups) {
    offsets.push(checkOffset(end));
    end += lookup.length;
  }
  return Buffer.concat([
    packWords([1, 0, 10, 10 + scripts.length, 10 + scripts.length + features.length]),
    scripts,
    features,
    packWords([lookups.length, ...offsets]),
    ...lookups,
  ]);
};

export const encodeGlyphClasses = (layout: Layout, firstMark: number, glyphCount: number) => {
  const classes = packWords([2, 2, 0, firstMark - 1, 1, firstMark, glyphCount - 1, 3]);
  const coverages = layout.filterSets.map(encodeCoverage);
  const offsets: number[] = [];
  let end = 4 + 4 * coverages.length;
  for (const coverage of coverages) {
    offsets.push(0, checkOffset(end));
    end += coverage.length;
  }
  return Buffer.concat([
    packWords([1, 2, 14, 0, 0, 0, 14 + classes.length]),
    classes,
    packWords([1, coverages.length, ...offsets]),
    ...coverages,
  ]);
};
