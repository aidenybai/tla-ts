import { createHash } from "node:crypto";
import { gen, property } from "@anomaly/tear/pbt";
import { describe, expect, it } from "vite-plus/test";
import { getBugTrace } from "../../../website/scripts/bug-trace";
import { NPM_FUZZ_STUDIES } from "../../../conformance/fuzz-studies";
import { NPM_STUDIES } from "../../../conformance/npm-studies";
import { ARCHIVED_NPM_BUGS, NPM_BUGS } from "../../../website/scripts/npm-bugs";
import { getGraphRows } from "../../../website/src/lib/graph-rows";
import { getInlineParts } from "../../../website/src/lib/inline-parts";
import { getLineMarks } from "../../../website/src/lib/line-marks";
import { fillRoot } from "../../../website/src/lib/page-html";
import {
  getExploredSearch,
  getSearch,
  getTraceSearch,
  type Search,
  type SearchState,
} from "../../../website/src/lib/search";
import { getSearchChart } from "../../../website/src/lib/search-chart";
import { getSectionId } from "../../../website/src/lib/section-id";
import { getChartLayout, LABEL_HEIGHT_PX } from "../../../website/src/lib/statechart-layout";
import { fileSystem } from "../../src/file-system";
import { check, TlaConfigError } from "../../src";
import exampleCharts from "../fixtures/state-graph/website-examples.json";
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

it("gives each npm study a slug of its own and an entry file that exists", () => {
  const studies = [...NPM_STUDIES, ...NPM_FUZZ_STUDIES];
  const bySlug = Map.groupBy(studies, (study) => study.slug ?? study.name);
  expect([...bySlug].flatMap((group) => (group[1].length > 1 ? [group[0]] : []))).toEqual([]);
  const entries = fileSystem.readdirSync(
    new URL("../../../conformance/npm-entries/", import.meta.url),
  );
  expect(
    studies.flatMap((study) =>
      study.entry?.startsWith("entry-") && !entries.includes(study.entry) ? [study.entry] : [],
    ),
  ).toEqual([]);
});

it("keeps the Sorani release report readable outside the active catalog", () => {
  const slug = "primelocale-sorani-saturday-sunday";
  const report = ARCHIVED_NPM_BUGS.get(slug);
  expect(report?.isFixed).toBe(true);
  expect(report?.body).toContain("https://github.com/primefaces/primelocale/pull/288");
  expect(ARCHIVED_NPM_BUGS.has("primelocale-bangla-literal-date")).toBe(false);
});

it("archives the xorBy report and keeps the other es-toolkit reports active", () => {
  const report = ARCHIVED_NPM_BUGS.get("es-toolkit-xorby-nonadjacent-arrays");
  expect(report?.isFixed).toBe(true);
  expect(report?.body).toContain("https://github.com/toss/es-toolkit/pull/2290");
  expect(NPM_BUGS.get("es-toolkit-camelcase-final-sigma")?.isFixed).toBe(false);
  expect(NPM_BUGS.get("es-toolkit-past-start")?.isFixed).toBe(false);
});

it("keeps the node-html-parser release example after the upstream fix", () => {
  const report = ARCHIVED_NPM_BUGS.get("node-html-parser-replace-with-attached-node");
  expect(report?.isFixed).toBe(true);
  expect(report?.summary).toContain("9.0.22");
  expect(report?.body).toContain("https://github.com/taoqf/node-html-parser/pull/383");
  expect(report?.body).toContain("diff --git a/src/nodes/html.ts");
});

it("keeps the two Effect 4.2.2 reports available after the upstream fixes", () => {
  const reset = ARCHIVED_NPM_BUGS.get("effect-cluster-sql-reset-chunks");
  const race = ARCHIVED_NPM_BUGS.get("effect-stream-race-error-not-caught");
  expect(reset?.isFixed).toBe(true);
  expect(reset?.body).toContain("https://github.com/Effect-TS/effect/pull/12350");
  expect(race?.isFixed).toBe(true);
  expect(race?.body).toContain(
    "https://github.com/Effect-TS/effect/commit/c1943c09d808c3975dcaf71ff93750c345aa5a8a",
  );
  expect(NPM_BUGS.get("effect-stream-zip-latest-goes-back")?.isFixed).toBe(false);
});

it("keeps the release diff and offers the matching replay for a newer revision", () => {
  const report = NPM_BUGS.get("fabric-negative-half-turn");
  expect(report?.body).toContain("diff --git a/src/util/misc/sin.ts");
  expect(report?.body).toContain("](/patches/fabric-negative-half-turn-ee8036b.patch)");
  expect(report?.body).toContain("check:npm-studies --revision fabric-negative-half-turn");
  expect(NPM_BUGS.get("fuse-js-expanded-highlight")?.body).toContain(
    "check:correctness --revision fuse-js-expanded-highlight",
  );
  expect(NPM_BUGS.get("primelocale-bangla-literal-date")?.body).not.toContain("--revision");
});

it("links the npm release without assuming a direct Node import", () => {
  const report = NPM_BUGS.get("measurements-js-max-chose-shorter-length");
  expect(report?.summary).toContain("Bun");
  expect(report?.body).toContain(
    "[@cjfulford/measurements-js@1.11.1](https://www.npmjs.com/package/@cjfulford/measurements-js/v/1.11.1)",
  );
  expect(report?.body).not.toContain("in Node gave the same result");
});

it("keeps links in multiline bug examples outside code blocks", () => {
  const report = NPM_BUGS.get("js-sdsl-vector-erase-by-iterator-skips-next");
  const example = report?.body.split("## The model")[0];
  expect(example).not.toContain("```text");
  expect(example).toContain("[separate shift bug](https://github.com/js-sdsl/js-sdsl/issues/213)");
});

it("keeps the recorded fuzz examples replayable at their original URLs", () => {
  for (const slug of [
    "klona-holes",
    "lodash-holes",
    "dequal-constructor",
    "fast-equals-constructor",
  ]) {
    const log = NPM_BUGS.get(slug)?.body.split("```text\n")[1].split("\n```")[0];
    expect(getBugTrace(slug, log ?? "")).toEqual([
      { call: undefined, variables: ["tested = FALSE", "safe = TRUE"] },
      { call: "check", variables: ["tested = TRUE", "safe = FALSE"] },
    ]);
  }
});

it("shows the currency.js counterexample in the statechart", () => {
  const log = NPM_BUGS.get("currency.js")?.body.split("```text\n")[1].split("\n```")[0];
  const chart = getTraceSearch(getBugTrace("currency.js", log ?? ""), () => undefined);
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
    expect(study.body).toContain(`bun run --cwd packages/conformance check:correctness ${slug}`);
    expect(study.body).toContain("Error: Invariant ResultMatches is violated.");
  }
});

it("shows the same Pareto result in the checked model and chart", async () => {
  const slug = "jstat-pareto-scale";
  const study = NPM_BUGS.get(slug);
  expect(study?.category).toBe("correctness");
  const log = study?.body.split("```text\n")[1].split("\n```")[0];
  const proof = study?.proof ?? "";
  const config = proof.split("---- CONFIG Result ----\n")[1].split("====")[0];
  const result = await check({ source: proof, config });
  expect(result.violation?.name).toBe("ResultMatches");
  expect(result.violation?.trace.map((step) => step.state)).toEqual([
    { input: 0, actual: 0, expected: 0 },
    { input: 2, actual: 8, expected: 4 },
  ]);
  const chart = getTraceSearch(getBugTrace(slug, log ?? ""), () => undefined);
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
  const proof = study?.proof ?? "";
  const config = proof.split("---- CONFIG Work ----\n")[1].split("====")[0];
  const result = await check({ source: proof, config });
  expect(result.status).toBe("invariant-violation");
  expect(result.violation?.name).toBe("WithinBudget");
  const readings = [0, 5, 11, 18, 26];
  expect(result.violation?.trace.map((step) => step.state)).toEqual(
    readings.map((original, item) => ({ proposed: 0, original, size: 4, item })),
  );
  const chart = getTraceSearch(getBugTrace(slug, log ?? ""), () => undefined);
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
  expect(() => getBugTrace("events", log)).toThrow(TlaConfigError);
});

it("preserves the end of a regular expression in a prerendered diff", () => {
  const shell = '<body><div id="root"></div></body>';
  const diff = "<code>new RegExp(`^[0-9]+$`)</code>";
  expect(fillRoot(shell, diff)).toBe(`<body><div id="root">${diff}</div></body>`);
});

it("keeps inline code inside a source link and leaves a quoted link literal", () => {
  const label = "`люты` for a heading";
  const [link, space, literal] = getInlineParts("[`люты` for a heading](/month) `[day](/day)`");
  expect(link).toMatchObject({ text: label, href: "/month" });
  expect(getInlineParts(link.text)).toMatchObject([
    { text: "люты", code: true },
    { text: " for a heading" },
  ]);
  expect(space.text).toBe(" ");
  expect(literal).toMatchObject({ text: "[day](/day)", code: true });
  expect(literal.href).toBeUndefined();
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

describe("the website reads TLC state graphs", () => {
  const readGraph = (name: string) =>
    fileSystem.readFileSync(
      new URL(`../fixtures/state-graph/${name}.dot`, import.meta.url),
      "utf8",
    );

  it("distinguishes a newline inside a string from the next state variable", () => {
    const graph = String.raw`1 [label="/\\ tested = TRUE\n/\\ text = \"\\ntitle: Home\""]`;
    const state = String.raw`tested = TRUE, text = "\ntitle: Home"`;
    const parsedGraph = getSearch(graph, state, () => undefined);
    expect(parsedGraph.checkedStates[0].isFailing).toBe(true);
    expect(parsedGraph.checkedStates[0].variables).toEqual([
      { name: "tested", value: "TRUE" },
      { name: "text", value: String.raw`"\ntitle: Home"` },
    ]);
  });

  it("keeps only the first occurrence of each call on a repeated edge", () => {
    const graph = getSearch(readGraph("FailedInvariant"), "x = 3", () => undefined);
    expect(graph.checkedStates.map((state) => state.call)).toEqual([undefined, "A", "B", "B"]);
    expect(graph.edges.map((edge) => edge.calls)).toEqual([["A"], ["B"], ["A"], ["B"]]);
    expect(graph.states.map((state) => state.text)).toEqual(["x = 0", "x = 1", "x = 3"]);
  });

  it("lists the first path to the WaterJugs violation in discovery order", () => {
    const graph = getSearch(readGraph("WaterJugs"), "large = 4, small = 3", () => undefined);
    expect(graph.checkedStates).toHaveLength(14);
    expect(graph.edges).toHaveLength(42);
    expect(graph.listedStates).toBe(graph.states);
    expect(graph.states.map((state) => state.text)).toEqual([
      "large = 0, small = 0",
      "large = 5, small = 0",
      "large = 2, small = 3",
      "large = 2, small = 0",
      "large = 0, small = 2",
      "large = 5, small = 2",
      "large = 4, small = 3",
    ]);
    expect(graph.states.at(-1)).toBe(graph.checkedStates.at(-1));
  });

  it("keeps both Mutex roots and the rails for unfinished sibling branches", () => {
    const graph = getSearch(readGraph("Mutex"), undefined, () => undefined);
    expect(graph.states.map((state) => state.call)).toEqual([
      undefined,
      undefined,
      "Request(0)",
      "Request(1)",
    ]);
    expect(graph.states[2].variables[0].value).toBe('(0 :> "waiting" @@ 1 :> "idle")');
    const rows = getGraphRows(graph).rows;
    expect(rows.map((row) => graph.checkedStates.indexOf(row.state))).toEqual([
      0, 2, 4, 8, 5, 3, 6, 9, 7, 1,
    ]);
    expect(rows[3].rails).toEqual([0, 1]);
    expect(rows[4].rails).toEqual([0]);
    expect(rows[5].rails).toEqual([]);
    expect(getExploredSearch(graph).edges).toHaveLength(8);
  });

  it("matches Mutex cards to their states and transitions after arranging the rows", () => {
    const graph = getSearch(readGraph("Mutex"), undefined, () => undefined);
    const chart = getSearchChart(graph, undefined);
    expect(chart.layout.cells.map((cell) => cell.id)).toEqual(
      graph.listedStates.map((state) => state.id),
    );
    expect(
      chart.layout.links.map((link) => [
        chart.states[link.isUp ? link.toIndex : link.fromIndex].id,
        chart.states[link.isUp ? link.fromIndex : link.toIndex].id,
      ]),
    ).toEqual(graph.edges.map((edge) => [edge.fromId, edge.toId]));
  });
});

describe("property: search", () => {
  it("uses the earliest visible source only when a state has no recorded parent", () => {
    const states = [
      createState(0, undefined),
      createState(1, undefined),
      createState(2, undefined),
      createState(3, 4),
    ];
    const graph = {
      states,
      listedStates: states,
      checkedStates: [...states, createState(4, undefined)],
      edges: [
        { fromId: "1", toId: "2", calls: ["later"] },
        { fromId: "0", toId: "2", calls: ["first"] },
        { fromId: "2", toId: "0", calls: ["back"] },
        { fromId: "0", toId: "3", calls: ["other"] },
        { fromId: "4", toId: "3", calls: ["a"] },
        { fromId: "4", toId: "3", calls: ["b"] },
      ],
    };
    expect(getGraphRows(graph).rows.map((row) => [row.state.id, row.link])).toEqual([
      ["0", "root"],
      ["2", "chain"],
      ["1", "root"],
      ["3", "root"],
    ]);
    expect(getExploredSearch(graph).edges).toEqual([graph.edges[4], graph.edges[5]]);
  });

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
  it("places a lone visible failure even when the rest of a cycle is hidden", () => {
    const layout = getChartLayout(
      [{ id: "0", label: "x = 0", color: undefined, hasIcon: true, isStart: false }],
      [
        ...Array.from({ length: 10 }, (_value, index) => ({
          fromId: String(index),
          toId: String(index + 1),
          label: "next",
          isOnBugPath: false,
        })),
        ...["0", "1", "2", "3"].map((toId) => ({
          fromId: "10",
          toId,
          label: "reset",
          isOnBugPath: false,
        })),
      ],
      {},
      undefined,
    );
    expect(layout.cells.map((cell) => cell.id)).toEqual(["0"]);
    expect(layout.links).toEqual([]);
  });

  const getCounterLayout = (count: number, jumps: [number, number][]) =>
    getChartLayout(
      Array.from({ length: count }, (_value, index) => ({
        id: String(index),
        label: `count = ${index}`,
        color: undefined,
        hasIcon: false,
        isStart: index === 0,
      })),
      [
        ...Array.from({ length: count - 1 }, (_value, index) => ({
          fromId: String(index),
          toId: String(index + 1),
          label: "increment",
          isOnBugPath: false,
        })),
        ...jumps.map((jump) => ({
          fromId: String(jump[0]),
          toId: String(jump[1]),
          label: "jump",
          isOnBugPath: false,
        })),
      ],
      {},
      undefined,
    );
  const getResets = (count: number) =>
    Array.from({ length: count - 1 }, (_value, index): [number, number] => [index + 1, 0]);

  it.each(Object.entries(exampleCharts))(
    "draws %s as it did before long jumps had rails",
    (_fileName, chart) => {
      const layout = getChartLayout(
        Array.from({ length: chart.states }, (_value, index) => ({
          id: String(index),
          label: `count = ${index}`,
          color: undefined,
          hasIcon: false,
          isStart: index === 0,
        })),
        chart.edges.split(" ").map((edge) => {
          const [fromId, toId] = edge.split("-");
          return { fromId, toId, label: "step", isOnBugPath: false };
        }),
        {},
        undefined,
      );
      const drawing = [layout.cells, layout.links.map((link) => [link.line, link.head])];
      expect(createHash("sha256").update(JSON.stringify(drawing)).digest("hex")).toBe(chart.layout);
    },
  );

  it("draws a jump over 12 rows through a lane in each row, and a longer one on a rail", () => {
    const shortJump = getCounterLayout(14, [[13, 0]]).links.at(-1);
    expect(shortJump?.railUse).toBe("none");
    expect(shortJump?.lanes).toHaveLength(12 * 3);
    const longJump = getCounterLayout(15, [[14, 0]]).links.at(-1);
    expect(longJump?.railUse).toBe("whole");
    expect(longJump?.lanes).toHaveLength(3);
  });

  it("draws a chain with a reset in proportion to its number of states", () => {
    for (const count of [125, 250, 500]) {
      const layout = getCounterLayout(count, getResets(count));
      expect(layout.links.flatMap((link) => link.lanes)).toHaveLength(3 * (count - 2));
      expect(layout.links.map((link) => link.line).join("").length).toBeLessThan(400 * count);
    }
  });

  it("moves every arrow into a state that skips a row to the rail of its longest arrow", () => {
    const layout = getCounterLayout(30, [...getResets(30), [0, 29], [20, 29], [9, 5]]);
    const rails = new Map(
      layout.links
        .filter((link) => link.railUse !== "none")
        .map((link) => [link.isUp ? link.fromIndex : link.toIndex, link.lanes[0]]),
    );
    expect([...rails.keys()]).toEqual([0, 29]);
    expect(rails.get(0)).not.toBe(rails.get(29));
    for (const railX of rails.values()) {
      for (const cell of layout.cells) expect(railX).toBeGreaterThan(cell.x + cell.width / 2);
      expect(railX).toBeLessThan(layout.right);
    }
    expect(layout.links.filter((link) => link.railUse !== "none")).toHaveLength(28 + 2);
    for (const link of layout.links.filter((found) => found.railUse !== "none")) {
      expect(link.lanes[0]).toBe(rails.get(link.isUp ? link.fromIndex : link.toIndex));
    }
    expect(layout.links.at(-1)).toMatchObject({ fromIndex: 5, toIndex: 9, railUse: "none" });
  });

  it("draws the whole of the longest arrow on a rail in each direction, and the ends of the others", () => {
    const layout = getCounterLayout(30, [...getResets(30), [0, 29], [20, 29], [24, 9], [2, 9]]);
    const railLinks = layout.links.filter((link) => link.railUse !== "none");
    expect(
      railLinks
        .filter((link) => link.railUse === "whole")
        .map((link) => [link.fromIndex, link.toIndex, link.isUp]),
    ).toEqual([
      [0, 29, true],
      [0, 29, false],
      [9, 24, true],
      [2, 9, false],
    ]);
    for (const link of railLinks) {
      if (link.railUse === "whole") expect(link.shownLine).toBe(link.line);
      else {
        const source = layout.cells[link.isUp ? link.toIndex : link.fromIndex];
        const next = layout.cells[link.isUp ? link.toIndex - 1 : link.fromIndex + 1];
        expect(link.line).toContain(link.shownLine.slice(link.shownLine.indexOf("C")));
        expect(link.shownLine).not.toContain("V");
        for (const point of link.shownLine.matchAll(/,(-?[\d.]+)/g)) {
          expect(Number(point[1])).toBeGreaterThan(Math.min(source.top, next.top));
          expect(Number(point[1])).toBeLessThan(Math.max(source.top, next.top) + source.height);
        }
      }
    }
  });

  it("puts the label of an arrow on a rail beside the state that the arrow leaves", () => {
    const layout = getCounterLayout(40, [...getResets(40), [0, 39], [20, 39]]);
    const boxes = layout.links.map((link) => ({
      left: link.labelX - link.labelWidth / 2,
      right: link.labelX + link.labelWidth / 2,
      top: link.labelY - LABEL_HEIGHT_PX / 2,
      bottom: link.labelY + LABEL_HEIGHT_PX / 2,
    }));
    for (const [index, link] of layout.links.entries()) {
      if (link.railUse === "none") continue;
      const source = layout.cells[link.isUp ? link.toIndex : link.fromIndex];
      const next = layout.cells[link.isUp ? link.toIndex - 1 : link.fromIndex + 1];
      expect(link.labelY).toBeGreaterThan(Math.min(source.top, next.top));
      expect(link.labelY).toBeLessThan(Math.max(source.top, next.top));
      expect(link.labelX).toBeLessThan(link.lanes[0]);
      for (const other of boxes.slice(index + 1)) {
        const box = boxes[index];
        expect(
          box.right <= other.left ||
            other.right <= box.left ||
            box.bottom <= other.top ||
            other.bottom <= box.top,
        ).toBe(true);
      }
    }
  });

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
      const rowTops = [...new Set(boxes.map((box) => box.top))].toSorted(
        (first, second) => first - second,
      );
      for (const link of layout.links) {
        expect(layout.cells[link.fromIndex]).toBeDefined();
        expect(layout.cells[link.toIndex]).toBeDefined();
        expect(`${link.line} ${link.head}`).not.toMatch(/NaN|Infinity|undefined/);
        const skippedRows =
          rowTops.indexOf(layout.cells[link.toIndex].top) -
          rowTops.indexOf(layout.cells[link.fromIndex].top) -
          1;
        expect(link.railUse).toBe("none");
        expect(link.shownLine).toBe(link.line);
        expect(link.lanes).toHaveLength(3 * Math.max(0, skippedRows));
        expect(Number.isFinite(link.labelX) && Number.isFinite(link.labelY)).toBe(true);
      }
    }),
  );
});
