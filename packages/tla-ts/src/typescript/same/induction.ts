import { getPresent } from "../../get-present";
import type { Input } from "./inputs";
import type { LoopRecord, LoopVariable } from "./loops";
import { findBroken, sampleLoops } from "./sample";
import type { Solve } from "./solve";
import { evaluateTerms, getSubterms, type Term, type Terms } from "./terms";

interface Invariant {
  same: ReadonlyMap<Term, Term>;
  facts: readonly Term[];
}

export interface Induction {
  isProved: (claim: Term) => Promise<boolean>;
  isStepProved: (path: string, claim: Term) => Promise<boolean>;
}

const MOST_ROUNDS = 3;

const joinPairs = (pairs: readonly (readonly [Term, Term])[]) => {
  const parents = new Map<Term, Term>();
  const find = (term: Term): Term => {
    let found = term;
    for (let next = parents.get(found); next !== undefined; next = parents.get(found)) found = next;
    return found;
  };
  for (const [left, right] of pairs) {
    const from = find(right);
    const into = find(left);
    if (from !== into) parents.set(from, into);
  }
  return new Map(Array.from(parents.keys(), (term) => [term, find(term)]));
};

const filterProved = async <Candidate>(
  candidates: readonly Candidate[],
  isProved: (candidate: Candidate) => Promise<boolean>,
) => {
  const proved: Candidate[] = [];
  for (const candidate of candidates) if (await isProved(candidate)) proved.push(candidate);
  return proved;
};

export const createInduction = async (
  terms: Terms,
  loops: readonly LoopRecord[],
  input: Input,
  roots: readonly Term[],
  solve: Solve,
): Promise<Induction> => {
  const paths = [...new Set(loops.map((loop) => loop.path))];
  const samples = sampleLoops(loops, input, roots);
  const ZERO = terms.literal("Num", 0);
  const implies = (test: Term, claim: Term) => terms.not(terms.and(test, terms.not(claim)));

  const isImpossible = async (claims: readonly Term[]) => {
    if (claims.includes(terms.FALSE)) return true;
    const answer = await solve(claims.filter((claim) => claim !== terms.TRUE));
    return answer.kind === "impossible";
  };

  const keepSampled = <Candidate>(
    path: string,
    candidates: readonly Candidate[],
    getClaim: (candidate: Candidate) => Term,
  ) => {
    const claims = candidates.map(getClaim);
    const ordered = getSubterms(claims);
    const broken = new Set<Term>();
    for (const sample of samples) {
      for (const step of getPresent(sample.steps.get(path))) {
        const values = evaluateTerms(ordered, step);
        for (const claim of claims) if (values.get(claim) !== true) broken.add(claim);
      }
    }
    return candidates.filter((_candidate, index) => !broken.has(claims[index]));
  };

  const getPairs = (variables: readonly LoopVariable[]) =>
    variables.flatMap((left, index) =>
      variables
        .slice(index + 1)
        .filter((right) => right.current.sort === left.current.sort)
        .map((right) => [left, right] as const),
    );

  const guessFacts = (variables: readonly LoopVariable[]) => {
    const pairs = getPairs(variables);
    const flags = variables.filter((variable) => variable.current.sort === "Bool");
    const numbers = variables.filter((variable) => variable.current.sort === "Num");
    const tests = [
      ...flags.flatMap((flag) => [flag.current, terms.not(flag.current)]),
      ...numbers.map((variable) => terms.apply("equal", variable.current, ZERO)),
    ];
    return [
      ...numbers.map((variable) => terms.apply("isAtMost", ZERO, variable.current)),
      ...getPairs(flags).map((pair) =>
        terms.apply("equal", pair[0].current, terms.not(pair[1].current)),
      ),
      ...tests.flatMap((test) => [
        ...variables.map((variable) =>
          implies(test, terms.apply("equal", variable.current, variable.initial)),
        ),
        ...pairs.map((pair) =>
          implies(test, terms.apply("equal", pair[0].current, pair[1].current)),
        ),
      ]),
    ];
  };

  let finalSame: ReadonlyMap<Term, Term> = new Map();
  let finalFacts: readonly Term[] = [];

  const findInvariant = async (path: string): Promise<Invariant> => {
    const variables = loops
      .filter((loop) => loop.path === path)
      .flatMap((loop) => loop.variables)
      .map((variable) => ({
        ...variable,
        initial: terms.substitute(variable.initial, finalSame),
        next: terms.substitute(variable.next, finalSame),
      }));
    const outer = [...input.conditions, ...finalFacts];
    const toInitial = new Map(variables.map((entry) => [entry.current, entry.initial]));
    const toNext = new Map(variables.map((entry) => [entry.current, entry.next]));
    const isTrueAtStart = (claim: Term) =>
      isImpossible([...outer, terms.not(terms.substitute(claim, toInitial))]);
    const getEquality = (pair: readonly [LoopVariable, LoopVariable]) =>
      terms.apply("equal", pair[0].current, pair[1].current);
    let pairs = await filterProved(keepSampled(path, getPairs(variables), getEquality), (pair) =>
      isTrueAtStart(getEquality(pair)),
    );
    const getSame = () =>
      joinPairs(pairs.map((pair) => [pair[0].current, pair[1].current] as const));
    const guesses = new Set(guessFacts(variables));
    guesses.delete(terms.TRUE);
    let facts = await filterProved(
      keepSampled(path, [...guesses], (fact) => fact),
      isTrueAtStart,
    );
    for (;;) {
      const same = getSame();
      const kept = [...new Set(facts.map((fact) => terms.substitute(fact, same)))];
      const held = [...outer, ...kept];
      const getGoal = (claim: Term) => terms.substitute(terms.substitute(claim, toNext), same);
      const pairGoals = pairs.map((pair) => getGoal(getEquality(pair)));
      const factGoals = facts.map(getGoal);
      const goals = [...new Set([...pairGoals, ...factGoals])].filter(
        (goal) => goal !== terms.TRUE,
      );
      const answer =
        goals.length === 0
          ? { kind: "impossible" as const }
          : await solve([...held, terms.not(terms.and(...goals))]);
      const broken = new Set(
        answer.kind === "possible" ? findBroken(held, goals, answer.assignment) : [],
      );
      if (answer.kind !== "impossible" && broken.size === 0) {
        for (const goal of goals) {
          if (!(await isImpossible([...held, terms.not(goal)]))) broken.add(goal);
        }
      }
      if (broken.size === 0) return { same, facts: kept };
      pairs = pairs.filter((_pair, index) => !broken.has(pairGoals[index]));
      facts = facts.filter((_fact, index) => !broken.has(factGoals[index]));
    }
  };

  const invariants = new Map<string, Invariant>();
  const toFinal = new Map(
    loops.flatMap((loop) =>
      loop.variables.map((variable) => [variable.current, variable.final] as const),
    ),
  );
  for (let round = 0; round < MOST_ROUNDS; round++) {
    const known = finalSame.size + finalFacts.length;
    for (const path of paths) {
      invariants.set(path, await findInvariant(path));
      const found = [...invariants.values()];
      finalSame = new Map(
        found.flatMap((invariant) =>
          Array.from(
            invariant.same,
            (entry) =>
              [getPresent(toFinal.get(entry[0])), getPresent(toFinal.get(entry[1]))] as const,
          ),
        ),
      );
      finalFacts = found.flatMap((invariant) =>
        invariant.facts
          .map((fact) => terms.substitute(terms.substitute(fact, toFinal), finalSame))
          .filter((fact) => fact !== terms.TRUE),
      );
    }
    if (finalSame.size + finalFacts.length === known) break;
  }

  return {
    isProved: (claim) =>
      isImpossible([
        ...input.conditions,
        ...finalFacts,
        terms.not(terms.substitute(claim, finalSame)),
      ]),
    isStepProved: (path, claim) => {
      const invariant = getPresent(invariants.get(path));
      const known = terms.substitute(terms.substitute(claim, finalSame), invariant.same);
      return isImpossible([
        ...input.conditions,
        ...finalFacts,
        ...invariant.facts,
        terms.not(known),
      ]);
    },
  };
};
