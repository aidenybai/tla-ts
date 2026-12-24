import {
  addReplacement,
  addRules,
  type ContextRule,
  type Coverage,
  type Layout,
  SKIP_BASES,
  skipOtherMarks,
} from "./layout";
import type { Marks } from "./marks";

export const addEvaluator = (layout: Layout, marks: Marks) => {
  const dominated = marks.takeMark();
  const holds = marks.takeMark();
  const fails = marks.takeMark();
  const violated = marks.takeMark();
  const stopped = marks.takeMark();
  const passed = marks.takeMark();
  const failed = marks.takeMark();
  const apply = (
    before: Coverage,
    replaced: Coverage,
    lookup: number,
    after?: readonly Coverage[],
  ): ContextRule => ({ before, input: [replaced], after, apply: [{ position: 0, lookup }] });
  const replace = (
    before: Coverage,
    replaced: Coverage,
    replacements: Coverage,
    after?: readonly Coverage[],
  ) => apply(before, replaced, addReplacement(layout, replaced, replacements), after);

  const flipRules = addRules(
    layout,
    skipOtherMarks(
      layout,
      [...marks.lowerBounds, ...marks.changes, ...marks.flippedChanges],
      SKIP_BASES,
    ),
    [
      replace(
        [...marks.lowerBounds, ...marks.flippedChanges],
        marks.changes,
        marks.flippedChanges.toReversed(),
      ),
    ],
  );
  const unflip = addReplacement(layout, marks.flippedChanges, marks.changes);

  const isKept = (slack: number) => slack > 0 && slack <= marks.slacks.length;
  const spend = (before: number, slack: number) => {
    const changes = marks.changes.flatMap((mark, index) => {
      const left = slack + (marks.changes.length - 1) / 2 - index;
      return isKept(left) ? [{ mark, left }] : [];
    });
    return changes.length === 0
      ? []
      : [
          replace(
            [before],
            changes.map((change) => change.mark),
            changes.map((change) => marks.getSlack(change.left)),
          ),
        ];
  };
  const losses = marks.changes.slice((marks.changes.length + 1) / 2);
  const asked = [marks.asked];
  const dominate = addReplacement(layout, marks.raises, dominated);
  const hold = addReplacement(layout, marks.bounds, holds);

  const evaluation = addRules(
    layout,
    skipOtherMarks(
      layout,
      [
        marks.maximums,
        marks.raises,
        marks.bounds,
        marks.budgets,
        marks.changes,
        marks.slacks,
        marks.asked,
        holds,
        fails,
        violated,
        stopped,
      ].flat(),
      SKIP_BASES,
    ),
    [
      ...marks.maximums.map((maximum, value) =>
        apply([maximum], marks.raises.slice(0, value + 1), dominate),
      ),
      replace(marks.maximums, marks.raises, marks.maximums),
      ...marks.maximums
        .slice(0, marks.bounds.length - 1)
        .map((maximum, value) => apply([maximum], marks.bounds.slice(value + 1), hold, asked)),
      replace(marks.maximums, marks.bounds, fails, asked),
      ...marks.budgets.flatMap((budget, index) => spend(budget, marks.budgets.length / 2 - index)),
      replace(marks.budgets, marks.changes, violated),
      ...marks.slacks.flatMap((slack, index) => spend(slack, marks.slacks.length - index)),
      replace(marks.slacks, losses, violated),
      replace([...violated, ...stopped], marks.changes, stopped),
      replace([...holds, ...marks.slacks], marks.asked, passed),
      replace([...fails, ...violated, ...stopped], marks.asked, failed),
    ],
  );
  layout.features.push(flipRules, unflip, evaluation);
  return {
    safe: [...holds, ...marks.slacks],
    unsafe: [...fails, ...violated],
    passed,
    failed,
  };
};

export type Verdicts = ReturnType<typeof addEvaluator>;
