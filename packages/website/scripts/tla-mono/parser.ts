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

export const addConsistencyChecks = (layout: Layout, marks: Marks) => {
  const getSymbol = marks.symbols.getMark;
  const getWord = marks.words.getMark;
  const begin = getSymbol("begin");
  const end = getSymbol("end");
  const thunk = getSymbol("thunk");
  const reject = (before: Coverage | undefined, rejected: Coverage): ContextRule => ({
    before,
    input: [rejected],
    apply: [{ position: 0, lookup: addReplacement(layout, rejected, marks.unknown) }],
  });
  const rejectMix = (left: Coverage, right: Coverage) =>
    addRules(layout, skipOtherMarks(layout, [...left, ...right], SKIP_BASES), [
      reject(left, right),
      reject(right, left),
    ]);
  return [
    rejectMix(getWord("count"), getWord("x")),
    rejectMix([...getWord("let"), ...getWord("exportConst"), ...thunk], getSymbol("define")),
    addRules(layout, skipOtherMarks(layout, [...begin, ...end, ...thunk], SKIP_BASES), [
      { before: begin, input: [end] },
      reject(begin, [...begin, ...thunk]),
      reject(undefined, end),
    ]),
  ];
};

export const addParser = (layout: Layout, marks: Marks) => {
  const getSymbol = marks.symbols.getMark;
  const getWord = marks.words.getMark;
  const starts: ContextRule[] = [];
  const rules: ContextRule[] = [];
  const addPath = (
    sources: Coverage | undefined,
    tokens: readonly Coverage[],
    targets: Coverage,
    after?: readonly Coverage[],
  ) => {
    let before = sources;
    for (let index = 0; index < tokens.length; index++) {
      const isLast = index === tokens.length - 1;
      const reached = isLast ? targets : marks.takeMark();
      (before === undefined ? starts : rules).push({
        before,
        input: [tokens[index]],
        after: isLast ? after : undefined,
        apply: [{ position: 0, lookup: addReplacement(layout, tokens[index], reached) }],
      });
      before = reached;
    }
  };

  const numbers = marks.numbers;
  const one = numbers.slice(1, 2);
  const variable = marks.variable;
  const name = [...marks.identifier, ...getWord("inc"), ...getWord("dec"), ...getWord("invariant")];
  const semicolon = getSymbol("semicolon");
  const define = getSymbol("define");
  const assign = getSymbol("assign");
  const plus = getSymbol("plus");
  const minus = getSymbol("minus");
  const less = getSymbol("less");
  const atMost = getSymbol("atMost");
  const close = getSymbol("close");
  const plusAssign = getSymbol("plusAssign");
  const minusAssign = getSymbol("minusAssign");
  const increment = getSymbol("increment");
  const decrement = getSymbol("decrement");

  const declared = marks.takeMark();
  const finished = marks.takeMark();
  const acted = [...finished, ...marks.raises];
  const unbounded = marks.raises.slice(-1);
  addPath(undefined, [getWord("let"), variable, assign, numbers], marks.maximums);
  addPath(undefined, [getWord("init"), define, variable, assign, numbers], marks.maximums);

  const exporting = marks.takeMark();
  const named = marks.takeMark();
  const body = marks.takeMark();
  const block = marks.takeMark();
  const closed = marks.takeMark();
  addPath([...marks.maximums, ...acted, ...closed], [semicolon], declared);
  addPath(declared, [getWord("exportConst")], exporting);
  addPath([...declared, ...exporting], [name], named);
  addPath(named, [assign, getSymbol("thunk")], body);
  addPath(body, [getSymbol("begin")], block);
  addPath([...acted, ...declared], [getSymbol("end")], closed);

  const bodyVariable = marks.takeMark();
  const blockVariable = marks.takeMark();
  const changed = [...bodyVariable, ...blockVariable];
  const assigned = marks.takeMark();
  const summand = marks.takeMark();
  const adding = marks.takeMark();
  const subtracting = marks.takeMark();
  addPath(body, [variable], bodyVariable);
  addPath(block, [variable], blockVariable);
  addPath(changed, [plusAssign], adding);
  addPath(changed, [minusAssign], subtracting);
  addPath(changed, [increment], unbounded);
  addPath(changed, [decrement], finished);
  addPath(changed, [assign], assigned);
  addPath(assigned, [variable], summand);
  addPath(summand, [plus], adding);
  addPath(summand, [minus], subtracting);
  addPath(adding, [numbers.slice(1)], unbounded);
  addPath(subtracting, [numbers], finished);
  addPath(
    assigned,
    [getSymbol("open"), variable, plus, one, close, getSymbol("modulo"), numbers.slice(1)],
    marks.raises,
    [[...semicolon, ...getSymbol("end"), ...name]],
  );

  const lowering = marks.takeMark();
  const addGuards = (
    sources: Coverage,
    increase: readonly Coverage[],
    decrease: readonly Coverage[],
  ) => {
    const below = marks.takeMark();
    const within = marks.takeMark();
    const above = marks.takeMark();
    addPath(sources, [less], below);
    addPath(sources, [atMost], within);
    addPath(sources, [[...getSymbol("more"), ...getSymbol("atLeast")]], above);
    addPath(below, [numbers], marks.raises, increase);
    addPath(within, [numbers], marks.raises.slice(1), increase);
    addPath([...below, ...within, ...above], [numbers], lowering, decrease);
  };
  const guarded = marks.takeMark();
  const raised = marks.takeMark();
  const lowered = marks.takeMark();
  addPath(block, [getWord("if"), getSymbol("open"), variable], guarded);
  addGuards(
    guarded,
    [close, variable, [...plusAssign, ...increment]],
    [close, variable, [...minusAssign, ...decrement]],
  );
  addPath(marks.raises, [close, variable], raised);
  addPath(raised, [plusAssign, one], finished);
  addPath(raised, [increment], finished);
  addPath(lowering, [close, variable], lowered);
  addPath(lowered, [minusAssign], subtracting);
  addPath(lowered, [decrement], finished);

  const next = marks.takeMark();
  const prime = getSymbol("prime");
  const conjunct = [getSymbol("and"), variable, prime, assign, variable];
  addPath([...marks.maximums, ...declared], [getWord("next"), define, variable], next);
  addPath(next, [prime, assign], assigned);
  addGuards(next, [...conjunct, plus], [...conjunct, minus]);
  addPath(marks.raises, [...conjunct, plus, one], finished);
  addPath(lowering, [...conjunct, minus], subtracting);

  const defined = marks.takeMark();
  const definedVariable = marks.takeMark();
  const settled = marks.takeMark();
  const asking = marks.takeMark();
  const checked = [...bodyVariable, ...definedVariable];
  addPath([...marks.maximums, ...acted], [name], defined);
  addPath([...named, ...defined], [define, variable], definedVariable);
  addPath(checked, [less, numbers], marks.bounds);
  addPath(checked, [atMost, numbers], marks.bounds.slice(1));
  addPath(marks.bounds, [semicolon], settled);
  addPath([...marks.bounds, ...settled, ...marks.changes], [getSymbol("comment")], asking);
  addPath(
    [...marks.bounds, ...settled, ...marks.changes, ...asking],
    [getSymbol("query")],
    marks.asked,
  );

  const traced = marks.takeMark();
  const stepping = marks.takeMark();
  const moreThan = marks.lowerBounds.slice(0, 1);
  const atLeast = marks.lowerBounds.slice(1);
  const losses = numbers.map((_mark, value) => marks.getChange(-value));
  addPath(undefined, [getWord("invariant"), variable], traced);
  addPath(
    traced,
    [less, numbers],
    numbers.map((_mark, value) => marks.getBudget(value)),
  );
  addPath(
    traced,
    [atMost, numbers],
    numbers.map((_mark, value) => marks.getBudget(value + 1)),
  );
  addPath(traced, [getSymbol("more")], moreThan);
  addPath(traced, [getSymbol("atLeast")], atLeast);
  addPath(
    moreThan,
    [numbers],
    numbers.map((_mark, value) => marks.getBudget(-value)),
  );
  addPath(
    atLeast,
    [numbers],
    numbers.map((_mark, value) => marks.getBudget(1 - value)),
  );
  addPath(marks.budgets, [getSymbol("bar"), variable, assign, numbers], losses);
  addPath(marks.changes, [getSymbol("arrow")], stepping);
  addPath(stepping, [getWord("inc")], [marks.getChange(-1)]);
  addPath(stepping, [getWord("dec")], [marks.getChange(1)]);
  addPath(stepping, [plus, numbers], losses);
  addPath(
    stepping,
    [minus, numbers],
    numbers.map((_mark, value) => marks.getChange(value)),
  );

  const allMarks = marks.getAllMarks();
  return addRules(layout, SKIP_BASES, [
    ...rules,
    { before: allMarks, input: [allMarks] },
    ...starts,
  ]);
};
