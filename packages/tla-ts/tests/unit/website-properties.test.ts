import { gen, property } from "@anomaly/tear/pbt";
import { describe, expect, it } from "vite-plus/test";
import { getBugReplay } from "../../../website/scripts/bug-replay";
import { NPM_BUGS } from "../../../website/scripts/npm-bugs";
import { getGraphRows } from "../../../website/src/lib/graph-rows";
import { getLineMarks } from "../../../website/src/lib/line-marks";
import { fillRoot } from "../../../website/src/lib/page-html";
import {
  getExploredSearch,
  getTraceSearch,
  type Search,
  type SearchState,
} from "../../../website/src/lib/search";
import { getSectionId } from "../../../website/src/lib/section-id";
import { getChartLayout } from "../../../website/src/lib/statechart-layout";
import { fileSystem } from "../../src/file-system";
import { check, TlaConfigError } from "../../src";
import { testProperty } from "./property-seeds";

const createState = (index: number, parentIndex: number | undefined): SearchState => ({
  id: String(index),
  parentId: parentIndex === undefined ? undefined : String(parentIndex),
  call: parentIndex === undefined ? undefined : "step()",
  line: undefined,
  text: `count = ${index}`,
  change: `count = ${index}`,
  variables: [{ name: "count", value: String(index) }],
  isFailing: false,
});

const search = gen
  .tuple(
    gen.array(gen.int({ min: 0, max: 7 }), { minLength: 1, maxLength: 8 }),
    gen.array(gen.tuple(gen.int({ min: 0, max: 7 }), gen.int({ min: 0, max: 7 })), {
      maxLength: 12,
    }),
  )
  .map((drawn): Search => {
    const states = drawn[0].map((parent, index) =>
      createState(index, index === 0 || parent >= index ? undefined : parent),
    );
    const edges = drawn[1]
      .filter((pair) => pair[0] < states.length && pair[1] < states.length)
      .map((pair) => ({ fromId: String(pair[0]), toId: String(pair[1]), calls: ["step()"] }));
    return {
      states,
      listedStates: states,
      checkedStates: states,
      edges: [
        ...states.flatMap((state) =>
          state.parentId === undefined
            ? []
            : [{ fromId: state.parentId, toId: state.id, calls: ["step()"] }],
        ),
        ...edges,
      ],
    };
  });

it("gives npm studies and featured bugs distinct URLs", () => {
  const featured = fileSystem.readdirSync(new URL("../../../website/bugs/", import.meta.url));
  expect([...NPM_BUGS.keys()].filter((slug) => featured.includes(`${slug}.md`))).toEqual([]);
});

it("shows the same currency.js counterexample in TLA+ and the statechart", async () => {
  const log = NPM_BUGS.get("currency.js")?.body.split("```text\n")[1].split("\n```")[0];
  const replay = getBugReplay("currency.js", log ?? "");
  const result = await check({
    source: replay.tla,
    config: "INIT Init\nNEXT Next\nINVARIANT BeforeFailure",
  });
  expect(result.status).toBe("invariant-violation");
  expect(result.violation?.trace.map((step) => step.state)).toEqual([
    { step: 1, dollars: 0, amount: 0 },
    { step: 2, dollars: -2147483648, amount: "2147483648" },
  ]);
  const chart = getTraceSearch(replay.trace, () => undefined);
  expect(chart.edges).toEqual([{ fromId: "0", toId: "1", calls: ["read(1)"] }]);
  expect(chart.states.map((state) => [state.text, state.isFailing])).toEqual([
    ["dollars = 0, amount = 0", false],
    ['dollars = -2147483648, amount = "2147483648"', true],
  ]);
});

it("publishes the checked models for all performance studies", () => {
  const studies = [...NPM_BUGS.values()].filter((study) => study.category === "performance");
  expect(studies).toHaveLength(200);
  for (const study of studies) expect(study.proof).toContain("THEOREM LessWork");
});

it("publishes the result comparison and reproduction command for each measured correctness bug", () => {
  const studies = [...NPM_BUGS].filter((entry) => entry[1].category === "correctness");
  expect(studies).toHaveLength(150);
  for (const [slug, study] of studies) {
    expect(study.proof).toContain("THEOREM Correct");
    expect(study.body).toContain(`pnpm --filter @tla-ts/conformance check:correctness ${slug}`);
    expect(study.body).toContain("Error: Invariant ResultMatches is violated.");
  }
});

it("shows the same Pareto result in the checked model and chart", async () => {
  const slug = "jstat-pareto-scale";
  const study = NPM_BUGS.get(slug);
  expect(study?.category).toBe("correctness");
  const log = study?.body.split("```text\n")[1].split("\n```")[0];
  const replay = getBugReplay(slug, log ?? "", study?.proof);
  const config = replay.tla.split("---- CONFIG Result ----\n")[1].split("====")[0];
  const result = await check({ source: replay.tla, config });
  expect(result.violation?.name).toBe("ResultMatches");
  expect(result.violation?.trace.map((step) => step.state)).toEqual([
    { input: 0, actual: 0, expected: 0 },
    { input: 2, actual: 8, expected: 4 },
  ]);
  const chart = getTraceSearch(replay.trace, () => undefined);
  expect(chart.states[1].variables).toEqual(
    expect.arrayContaining([
      { name: "input", value: "2" },
      { name: "actual", value: "8" },
      { name: "expected", value: "4" },
    ]),
  );
});

it("shows Zod's measured enum reads in the TLA+ model and statechart", async () => {
  const slug = "zod-enum-reverse-lookup";
  const study = NPM_BUGS.get(slug);
  const log = study?.body.split("```text\n")[1].split("\n```")[0];
  const replay = getBugReplay(slug, log ?? "", study?.proof);
  const config = replay.tla.split("---- CONFIG Work ----\n")[1].split("====")[0];
  const result = await check({ source: replay.tla, config });
  expect(result.status).toBe("invariant-violation");
  expect(result.violation?.name).toBe("WithinBudget");
  const readings = [0, 5, 11, 18, 26];
  expect(result.violation?.trace.map((step) => step.state)).toEqual(
    readings.map((original, item) => ({ proposed: 0, original, size: 4, item })),
  );
  const chart = getTraceSearch(replay.trace, () => undefined);
  expect(chart.edges).toEqual(
    readings.slice(1).map((_value, index) => ({
      fromId: String(index),
      toId: String(index + 1),
      calls: ["CheckEnumPair"],
    })),
  );
  expect(chart.states.map((state) => [state.text, state.isFailing])).toEqual(
    readings.map((original, item) => [
      `proposed = 0, original = ${original}, size = 4, item = ${item}`,
      item === readings.length - 1,
    ]),
  );
});

it("rejects a bug trace that skips a state", () => {
  const log = [
    "Error: Invariant runsOnce is violated.",
    "State 1: <Initial predicate>\ncalls = 0",
    "State 3: <emit()>\ncalls = 2",
  ].join("\n\n");
  expect(() => getBugReplay("events", log)).toThrow(TlaConfigError);
});

it("preserves the end of a regular expression in a prerendered diff", () => {
  const shell = '<body><div id="root"></div></body>';
  const diff = "<code>new RegExp(`^[0-9]+$`)</code>";
  expect(fillRoot(shell, diff)).toBe(`<body><div id="root">${diff}</div></body>`);
});

describe("property: section ids", () => {
  testProperty(
    "makes an id of lower-case letters, digits and hyphens, and keeps one it made",
    property(gen.string({ maxLength: 30 }), (title) => {
      const id = getSectionId(title);
      expect(id).toMatch(/^[a-z0-9-]*$/);
      expect(getSectionId(id)).toBe(id);
    }),
  );
});

describe("property: line marks", () => {
  const lines = gen.array(gen.string({ minLength: 1, maxLength: 6, charset: "alphanumeric" }), {
    minLength: 1,
    maxLength: 5,
  });
  const spans = gen.array(
    gen.tuple(
      gen.int({ min: 0, max: 4 }),
      gen.int({ min: 0, max: 5 }),
      gen.int({ min: 1, max: 6 }),
    ),
    { maxLength: 5 },
  );

  testProperty(
    "gives each line its own marks, at offsets from the line's start",
    property(lines, spans, (drawnLines, drawnSpans) => {
      const starts = drawnLines.map((_line, index) =>
        drawnLines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0),
      );
      const placed = drawnSpans.map((span) => {
        const lineIndex = span[0] % drawnLines.length;
        const start = span[1] % drawnLines[lineIndex].length;
        const end = Math.min(start + span[2], drawnLines[lineIndex].length);
        return { lineIndex, start, end };
      });
      const lineMarks = getLineMarks(
        drawnLines,
        placed.map((mark) => ({
          name: "name",
          start: starts[mark.lineIndex] + mark.start,
          end: starts[mark.lineIndex] + mark.end,
        })),
      );
      expect(lineMarks).toEqual(
        drawnLines.map((_line, index) =>
          placed
            .filter((mark) => mark.lineIndex === index)
            .map((mark) => ({ name: "name", start: mark.start, end: mark.end })),
        ),
      );
    }),
  );
});

describe("property: search", () => {
  testProperty(
    "lists every state of a search once in the graph rows",
    property(search, (drawn) => {
      const rows = getGraphRows(drawn).rows;
      expect(rows.map((row) => row.state.id).toSorted()).toEqual(
        drawn.listedStates.map((state) => state.id).toSorted(),
      );
      for (const row of rows) {
        expect(row.depth).toBeGreaterThanOrEqual(0);
        expect(row.link === "root" ? row.depth : 0).toBe(0);
        expect(row.rails.every((rail) => rail < row.depth)).toBe(true);
      }
    }),
  );

  testProperty(
    "keeps only the edges that found a state in the explored search",
    property(search, (drawn) => {
      const explored = getExploredSearch(drawn);
      expect(explored.listedStates).toBe(drawn.checkedStates);
      const found = drawn.checkedStates.filter((state) => state.parentId !== undefined);
      expect(new Set(explored.edges.map((edge) => `${edge.fromId} ${edge.toId}`))).toEqual(
        new Set(found.map((state) => `${state.parentId} ${state.id}`)),
      );
    }),
  );

  testProperty(
    "turns a trace into a chain that fails at its last step",
    property(gen.array(gen.int({ min: 0, max: 3 }), { minLength: 1, maxLength: 6 }), (counts) => {
      const traced = getTraceSearch(
        counts.map((count, index) => ({
          call: index === 0 ? undefined : "step()",
          variables: [`count = ${count}`],
        })),
        () => undefined,
      );
      expect(traced.states).toHaveLength(counts.length);
      expect(traced.edges).toHaveLength(counts.length - 1);
      expect(traced.states.filter((state) => state.isFailing)).toEqual([traced.states.at(-1)]);
      expect(getGraphRows(traced).rows.map((row) => row.state)).toEqual(traced.states);
    }),
  );
});

describe("property: statechart layout", () => {
  testProperty(
    "places every state once, inside the chart, without overlap",
    property(search, (drawn) => {
      const layout = getChartLayout(
        drawn.listedStates.map((state) => ({
          id: state.id,
          label: state.text,
          color: undefined,
          hasIcon: false,
          isStart: state.parentId === undefined,
        })),
        drawn.edges.map((edge) => ({
          fromId: edge.fromId,
          toId: edge.toId,
          label: "step",
          isOnBugPath: false,
        })),
        {},
        undefined,
      );
      const placed = drawn.listedStates.map((state) =>
        layout.cells.filter((cell) => cell.id === state.id),
      );
      expect(placed.map((cells) => cells.length)).toEqual(drawn.listedStates.map(() => 1));
      const boxes = placed.map((cells) => ({
        left: cells[0].x - cells[0].width / 2,
        right: cells[0].x + cells[0].width / 2,
        top: cells[0].top,
        bottom: cells[0].top + cells[0].height,
      }));
      for (const [index, box] of boxes.entries()) {
        expect(Object.values(box).every((value) => Number.isFinite(value))).toBe(true);
        expect(box.left).toBeGreaterThanOrEqual(layout.left);
        expect(box.right).toBeLessThanOrEqual(layout.right);
        expect(box.top).toBeGreaterThanOrEqual(layout.top);
        expect(box.bottom).toBeLessThanOrEqual(layout.bottom);
        for (const other of boxes.slice(index + 1)) {
          expect(
            box.right <= other.left ||
              other.right <= box.left ||
              box.bottom <= other.top ||
              other.bottom <= box.top,
          ).toBe(true);
        }
      }
      for (const link of layout.links) {
        expect(layout.cells[link.fromIndex]).toBeDefined();
        expect(layout.cells[link.toIndex]).toBeDefined();
        expect(`${link.line} ${link.head}`).not.toMatch(/NaN|Infinity|undefined/);
        expect(Number.isFinite(link.labelX) && Number.isFinite(link.labelY)).toBe(true);
      }
    }),
  );
});
