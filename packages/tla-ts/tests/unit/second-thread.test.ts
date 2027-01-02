import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const CLI = join(import.meta.dirname, "../../dist/cli.js");
const DIRECTORY = mkdtempSync(join(tmpdir(), "tla-ts-second-thread-"));

const getSpec = (next: string, invariant: string) =>
  `---- MODULE M ----
EXTENDS Integers, FiniteSets, Sequences
VARIABLES x, y, z
Init == x = 0 /\\ y = 0 /\\ z = {}
Move == \\/ x < 60 /\\ x' = x + 1 /\\ UNCHANGED <<y, z>>
        \\/ y < 60 /\\ y' = y + 1 /\\ UNCHANGED <<x, z>>
        \\/ x > y /\\ \\E e \\in 1..5: z' = z \\cup {e} /\\ UNCHANGED <<x, y>>
Next == ${next}
Inv == ${invariant}
Climb == x < 60 /\\ x' = x + 1 /\\ UNCHANGED <<y, z>>
Fair == Init /\\ [][Next]_<<x, y, z>> /\\ WF_<<x, y, z>>(Next) /\\ SF_<<x, y, z>>(Climb)
====`;

const CASES: [string, string, string][] = [
  ["every state", "Move \\/ UNCHANGED <<x, y, z>>", "Cardinality(z) <= 5"],
  ["a broken invariant", "Move", "~(x = 50 /\\ y = 31 /\\ z = {1, 3})"],
  ["a deadlock", "~(x = 47 /\\ y = 40) /\\ Move", "TRUE"],
  ["an invariant that fails to evaluate", "Move", "x + y < 90 \\/ 1 \\div (95 - x - y) # 7"],
  ["a next state that fails to evaluate", "Move /\\ (x + y < 88 \\/ <<1>>[x + y] = 1)", "TRUE"],
];

const NEXT = "Move \\/ UNCHANGED <<x, y, z>>";
const TURNING_NEXT =
  "Move \\/ UNCHANGED <<x, y, z>> \\/ (x = 30 /\\ x' = 3 /\\ UNCHANGED <<y, z>>)";

const PROPERTIES: [string, string, string][] = [
  ["a property that holds", NEXT, "(x = 7) ~> (x = 60)"],
  ["a property that holds in every suffix", NEXT, "(<>[](x = 60)) /\\ [](x = 3 => <>(x > 20))"],
  ["a broken property", NEXT, "(x = 7) ~> (z = {1})"],
  ["a property of steps", NEXT, "[]<><<x' # x>>_x \\/ <>[](x = 60)"],
  ["a property that fails to evaluate", NEXT, "[]<>(x + y < 50 \\/ 1 \\div (55 - x - y) # 7)"],
  ["a property of states that it reaches twice", TURNING_NEXT, "(x = 7 /\\ y = 25) ~> (x > 20)"],
  [
    "a broken property of states that it reaches twice",
    TURNING_NEXT,
    "(x = 7 /\\ y = 25) ~> (x = 60)",
  ],
  ["a property of every step", NEXT, "[][x' >= x /\\ (x' # x \\/ y' >= y)]_<<x, y>>"],
  ["a broken property of every step", NEXT, "[][x' < 31 \\/ y' < 33]_<<x, y>>"],
  ["a property of every step that fails to evaluate", NEXT, "[][1 \\div (31 - x) # 7]_<<x, y>>"],
];

const NUMBERS = `---- MODULE M ----
EXTENDS Integers
VARIABLES x, y, z, isDone
Init == x = 0 /\\ y = 0 /\\ z = 0 /\\ isDone = FALSE
Next == \\/ x < 64 /\\ x' = x + 1 /\\ UNCHANGED <<y, z, isDone>>
        \\/ y < 64 /\\ y' = y + 1 /\\ UNCHANGED <<x, z, isDone>>
        \\/ z < 64 /\\ z' = z + 1 /\\ UNCHANGED <<x, y, isDone>>
        \\/ x > y /\\ isDone' = ~isDone /\\ UNCHANGED <<x, y, z>>
        \\/ UNCHANGED <<x, y, z, isDone>>
Inv == INVARIANT_HERE
====`;

const RECORDS = `---- MODULE M ----
EXTENDS Integers, FiniteSets
VARIABLES sent, x
Init == sent = {} /\\ x = 0
Next == \\/ x < 14 /\\ x' = x + 1 /\\ UNCHANGED sent
        \\/ \\E y \\in 0..3: Cardinality(sent) < 3 /\\ sent' = sent \\cup {[from |-> x, to |-> y]} /\\ UNCHANGED x
        \\/ UNCHANGED <<sent, x>>
Inv == INVARIANT_HERE
====`;

const FEW_RECORDS = `---- MODULE M ----
EXTENDS Integers, FiniteSets
VARIABLES sent, x, y, z
Init == sent = {} /\\ x = 0 /\\ y = 0 /\\ z = 0
Next == \\/ x < 40 /\\ x' = x + 1 /\\ UNCHANGED <<sent, y, z>>
        \\/ y < 20 /\\ y' = y + 1 /\\ UNCHANGED <<sent, x, z>>
        \\/ z < 20 /\\ z' = z + 1 /\\ UNCHANGED <<sent, x, y>>
        \\/ x % 8 = 7 /\\ y > 15 /\\ sent' = sent \\cup {[from |-> x, to |-> "all"]} /\\ UNCHANGED <<x, y, z>>
        \\/ UNCHANGED <<sent, x, y, z>>
Inv == INVARIANT_HERE
====`;

const SETS = `---- MODULE M ----
EXTENDS Integers, FiniteSets
VARIABLES seen, names, x, y, z
Init == seen = {} /\\ names = {} /\\ x = 0 /\\ y = 0 /\\ z = 0
Next == \\/ x < 45 /\\ x' = x + 1 /\\ UNCHANGED <<seen, names, y, z>>
        \\/ y < 20 /\\ y' = y + 1 /\\ UNCHANGED <<seen, names, x, z>>
        \\/ z < 20 /\\ z' = z + 1 /\\ UNCHANGED <<seen, names, x, y>>
        \\/ x % 15 = 14 /\\ seen' = seen \\cup {x} /\\ UNCHANGED <<names, x, y, z>>
        \\/ y > 17 /\\ \\E name \\in {"a", "b"}: names' = names \\cup {name} /\\ UNCHANGED <<seen, x, y, z>>
        \\/ UNCHANGED <<seen, names, x, y, z>>
Inv == INVARIANT_HERE
====`;

const WIDENING = `---- MODULE M ----
EXTENDS Integers
VARIABLES x, y, z, f
Init == x = 0 /\\ y = 0 /\\ z = 0 /\\ f = [k \\in 1..2 |-> 0]
Next == \\/ x < 36 /\\ x' = x + 1 /\\ f' = [f EXCEPT ![1] = LIMIT_HERE] /\\ UNCHANGED <<y, z>>
        \\/ y < 36 /\\ y' = y + 1 /\\ f' = [f EXCEPT ![2] = y + 1] /\\ UNCHANGED <<x, z>>
        \\/ z < 36 /\\ z' = z + 1 /\\ UNCHANGED <<x, y, f>>
Inv == INVARIANT_HERE
====`;

const SPECS: [string, string, string][] = [
  ["values that grow too large", WIDENING.replace("LIMIT_HERE", "8 * x"), "f[2] <= 36"],
  ["values that turn negative", WIDENING.replace("LIMIT_HERE", "20 - x"), "f[2] <= 36"],
  ["every state of numbers", NUMBERS, "x + y + z <= 192"],
  ["a broken invariant of numbers", NUMBERS, "~(x = 61 /\\ y = 57 /\\ z = 58 /\\ isDone)"],
  ["every state of sets of large numbers", SETS, "Cardinality(seen) + Cardinality(names) <= 5"],
  ["a broken invariant of sets", SETS, '~(44 \\in seen /\\ names = {"b"} /\\ y = 19)'],
  ["every state of records found on the way", RECORDS, "Cardinality(sent) <= 3"],
  ["every state of a few records", FEW_RECORDS, "Cardinality(sent) <= 5"],
  ["a broken invariant of a few records", FEW_RECORDS, "Cardinality(sent) < 5 \\/ x + y < 70"],
  ["a broken invariant of records", RECORDS, "~([from |-> 9, to |-> 2] \\in sent /\\ x = 11)"],
];

const INITIAL = `---- MODULE M ----
EXTENDS Integers, Sequences
VARIABLES x, y, z, items
vars == <<x, y, z, items>>
Init == x \\in 0..19 /\\ y \\in 0..19 /\\ z \\in 0..19 /\\ items = <<>>
Next == \\/ x = 0 /\\ Len(items) < 2 /\\ items' = Append(items, y) /\\ UNCHANGED <<x, y, z>>
        \\/ UNCHANGED vars
Inv == INVARIANT_HERE
====`;

const INVARIANTS: [string, string][] = [
  ["initial states", "x + y + z <= 57"],
  ["a broken invariant of a late initial state", "~(x = 17 /\\ y = 3 /\\ z = 11)"],
  ["the first of several broken invariants", "x < 12 \\/ (y + z) % 7 # 3"],
  ["a broken invariant of the last initial state", "x + y + z < 57"],
  ["an invariant that fails in an initial state", "x < 15 \\/ 1 \\div (y + z - 9) # 7"],
];

const getProgram = (failure: string, invariant: string) =>
  `let items: number[] = []; let total = 0; const seen = new Map<string, number>();
export const push = (item: 0 | 1 | 2) => { if (items.length < 4) items = [...items, item]; };
export const count = (key: "a" | "b") => { seen.set(key, items.filter((item) => item > 1).length); };
export const add = () => { ${failure} total = items.reduce((sum, item) => (sum + item) % 5, total); };
export const isSound = () => ${invariant};
`;

const PROGRAMS: [string, string, string][] = [
  ["every state", "", "items.length <= 4"],
  ["a broken invariant", "", "!(total === 4 && items.length === 4 && seen.get('a') === 2)"],
  [
    "an action that throws",
    "if (total === 3 && items.length === 4 && seen.get('b') === 2) throw new Error('late');",
    "true",
  ],
];

const GROWING = `---- MODULE M ----
EXTENDS Integers, FiniteSets
VARIABLES sent, x, y, z
Init == sent = {} /\\ x = 0 /\\ y = 0 /\\ z = 0
Next == \\/ x < 90 /\\ x' = x + 1 /\\ UNCHANGED <<sent, y, z>>
        \\/ y < 60 /\\ y' = y + 1 /\\ UNCHANGED <<sent, x, z>>
        \\/ z < 60 /\\ z' = z + 1 /\\ UNCHANGED <<sent, x, y>>
        \\/ GUARD_HERE /\\ sent' = sent \\cup {[from |-> y, to |-> "all"]} /\\ UNCHANGED <<x, y, z>>
        \\/ UNCHANGED <<sent, x, y, z>>
Inv == INVARIANT_HERE
====`;

const GROWING_SPECS: [string, string, string][] = [
  ["records found late", "x = 85 /\\ y = z /\\ y % 20 = 1", "Cardinality(sent) <= 5"],
  ["a broken invariant after late records", "x = 70 /\\ y = 60", "~(sent # {} /\\ x = 75)"],
  ["a broken invariant of a late state", "FALSE", "~(x = 88 /\\ y = 41 /\\ z = 42)"],
];

const LATE_RECORD = '[from |-> 1, to |-> "all"] \\in sent';

const ASKING = GROWING.replace("z < 60", `z < (IF ${LATE_RECORD} THEN 30 ELSE 60)`)
  .replace("GUARD_HERE", GROWING_SPECS[0][1])
  .replace("INVARIANT_HERE", GROWING_SPECS[0][2]);

const HIDING = `---- MODULE M ----
EXTENDS Integers, FiniteSets, TLC
CONSTANTS Names
VARIABLES x, y, z, held, hidden
vars == <<x, y, z, held, hidden>>
Images == Permutations(Names)
Init == x = 0 /\\ y = 0 /\\ z = 0 /\\ held = {} /\\ hidden = 0
Climb == x < 20 /\\ x' = x + 1 /\\ hidden' = (hidden + 1) % 3 /\\ UNCHANGED <<y, z, held>>
Next == \\/ Climb
        \\/ y < 20 /\\ y' = y + 1 /\\ hidden' = 0 /\\ UNCHANGED <<x, z, held>>
        \\/ z < 20 /\\ z' = z + 1 /\\ UNCHANGED <<x, y, held, hidden>>
        \\/ x % 4 = y % 4 /\\ x > 0 /\\ \\E name \\in Names: held' = held \\cup {name} /\\ UNCHANGED <<x, y, z, hidden>>
        \\/ x = 20 /\\ hidden' = 2 /\\ UNCHANGED <<x, y, z, held>>
Spec == Init /\\ [][Next]_vars /\\ WF_vars(Next) /\\ SF_vars(Climb)
Reordered == <<hidden, z, y, x, held>>
Shown == <<x, y, z, held>>
Computed == <<x, y, z, held, hidden = 2>>
Property == PROPERTY_HERE
====`;

const KEYS = ["VIEW Reordered", "VIEW Shown", "VIEW Computed", "SYMMETRY Images"];

const HIDING_PROPERTIES: [string, string][] = [
  ["a property that holds", "(hidden = 0 \\/ x = 20) ~> (hidden = 2)"],
  ["a broken property", "(hidden = 2) ~> (hidden = 0 \\/ held = {})"],
  ["a property of steps", "[]<><<hidden' # hidden>>_hidden"],
];

const PACKED = `---- MODULE M ----
EXTENDS Integers
CONSTANT Limit
VARIABLES level, isOpen, turn
Keys == 1..6
Init == level = [key \\in Keys |-> 0] /\\ isOpen = [key \\in Keys |-> FALSE] /\\ turn = 1
Climb(key) == level[key] < Limit /\\ level' = [level EXCEPT ![key] = @ + 1] /\\ UNCHANGED <<isOpen, turn>>
Flip(key) == turn = key /\\ level[key] = Limit /\\ isOpen' = [isOpen EXCEPT ![key] = ~@]
             /\\ turn' = (turn % 6) + 1 /\\ UNCHANGED level
Next == \\/ \\E key \\in Keys: Climb(key) \\/ Flip(key)
        \\/ UNCHANGED <<level, isOpen, turn>>
Inv == INVARIANT_HERE
====`;

const PACKED_SPECS: [string, string][] = [
  ["every state", "turn \\in Keys"],
  ["a broken invariant of a late state", "~(isOpen[4] /\\ level[5] = 1 /\\ level[6] = 2)"],
  ["the first of several broken invariants", "turn < 3 \\/ level[5] + level[6] < 2"],
  ["an invariant that fails to evaluate", "turn < 4 \\/ 1 \\div (3 - level[5] - level[6]) # 7"],
];

const HASHED = `---- MODULE M ----
EXTENDS Integers, FiniteSets
VARIABLES level, sent, phase
Keys == 1..6
Phases == <<"idle", "a", "waiting for more">>
Init == level = [key \\in Keys |-> 0] /\\ sent = {} /\\ phase = [key \\in Keys |-> "idle"]
Climb(key) == level[key] < 6 /\\ level' = [level EXCEPT ![key] = @ + 1]
              /\\ sent' = (IF level[key] % 3 = 0 THEN sent \\cup {<<key, level[key]>>} ELSE sent)
              /\\ phase' = [phase EXCEPT ![key] = Phases[(level[key] % 3) + 1]]
Next == (\\E key \\in Keys: Climb(key)) \\/ UNCHANGED <<level, sent, phase>>
Inv == INVARIANT_HERE
====`;

const HASHED_SPECS: [string, string][] = [
  ["every state", "Cardinality(sent) < 13"],
  ["a broken invariant of a late state", "~(level[1] = 5 /\\ level[2] = 4 /\\ <<3, 3>> \\in sent)"],
];

const LIMIT = "level[1] + level[2] < 7";

const CONSTRAINED_SPECS: [string, string, string][] = [
  ["every state", "TRUE", LIMIT],
  [
    "a broken invariant of a state outside it",
    "~(level[1] + level[2] = 7 /\\ level[3] + level[4] = 12 /\\ level[5] = 5)",
    LIMIT,
  ],
  [
    "a broken invariant of a state inside it",
    "~(level[1] = 5 /\\ level[3] + level[4] = 12 /\\ level[5] = 5 /\\ <<6, 3>> \\in sent)",
    LIMIT,
  ],
  [
    "a constraint that fails to evaluate",
    "TRUE",
    `${LIMIT} /\\ (level[3] + level[4] + level[6] < 18 \\/ 1 \\div (level[5] - 6) # 7)`,
  ],
  [
    "an invariant that fails to evaluate outside it",
    `${LIMIT} \\/ level[3] + level[4] < 12 \\/ 1 \\div (level[5] - 5) # 7`,
    LIMIT,
  ],
];

const REFINING = `---- MODULE M ----
EXTENDS Integers
VARIABLES board, clock
vars == <<board, clock>>
Keys == 1..3
Init == board = [key \\in Keys |-> 0] /\\ clock = 0
Place(key) == board[key] < 3 /\\ board' = [board EXCEPT ![key] = @ + 1] /\\ clock' = clock
Tick == clock' = (clock + 1) % 5 /\\ board' = board
Next == Tick \\/ \\E key \\in Keys: Place(key)
Spec == Init /\\ [][Next]_vars
Total == board[1] + board[2] + board[3]
View == [key \\in Keys |-> board[key] \\div 2]
Change == \\E key \\in Keys, amount \\in 1..2: View' = [View EXCEPT ![key] = @ + amount]
Late == \\E key \\in Keys, amount \\in 1..2: View' = [View EXCEPT ![key] = @ + amount] /\\ clock' < 9
Failing == \\E key \\in Keys, amount \\in 1..2: (Total = 7 => 1 \\div (Total - 7) = 0) /\\ View' = [View EXCEPT ![key] = @ + amount]
Unseen == \\E key \\in Keys, amount \\in 1..2: (Total = 5 /\\ clock' = 4 => 1 \\div (clock' - 4) = 0) /\\ View' = [View EXCEPT ![key] = @ + amount]
Property == [][PROPERTY_HERE]_View
====`;

const REFINING_PROPERTIES: [string, string, number][] = [
  ["holds", "Change", 0],
  ["reads what the subscript leaves out", "Late", 0],
  ["is broken by a step", "Change /\\ View'[2] = 0", 13],
  ["fails to evaluate for a state", "Failing", 255],
  ["fails to evaluate for a step that keeps the subscript", "Unseen", 255],
];

const FANNING = `---- MODULE M ----
EXTENDS Integers
VARIABLES depth, value
Width == CASE value % 6 = 0 -> 70 [] value % 6 = 1 -> 31 [] value % 6 = 2 -> 32 [] value % 6 = 3 -> 33
           [] value % 6 = 4 -> 1 [] OTHER -> 0
Init == depth = 0 /\\ value = 0
Next == \\/ depth < 4 /\\ \\E item \\in 1..70: item <= Width /\\ depth' = depth + 1 /\\ value' = (value * 71 + item) % 90001
        \\/ UNCHANGED <<depth, value>>
Inv == INVARIANT_HERE
====`;

const FANNING_SPECS: [string, string][] = [
  ["every state", "value < 90001"],
  ["a broken invariant of a late state", "~(depth = 4 /\\ value % 9973 = 42)"],
];

const LIVE_FANNING = `---- MODULE M ----
EXTENDS Integers
VARIABLES depth, value, mark
vars == <<depth, value, mark>>
Width == CASE value % 6 = 0 -> 70 [] value % 6 = 1 -> 31 [] value % 6 = 2 -> 32 [] value % 6 = 3 -> 33
           [] value % 6 = 4 -> 1 [] OTHER -> 0
Init == depth = 0 /\\ value = 0 /\\ mark = 0
Dive == depth < 3 /\\ \\E item \\in 1..70: /\\ item <= Width
                                     /\\ depth' = depth + 1
                                     /\\ value' = (value * 71 + item \\div 2) % 1501
                                     /\\ mark' = MARK_HERE
Rise == depth > 0 /\\ \\E item \\in 0..2: depth' = depth - 1 /\\ value' = item /\\ mark' = 0
Next == Dive \\/ Rise \\/ UNCHANGED vars
Spec == Init /\\ [][Next]_vars /\\ WF_vars(Dive) /\\ SF_vars(Rise)
Limit == value % 13 # 5
Inv == INVARIANT_HERE
Property == PROPERTY_HERE
====`;

const NUMBER_MARK = "item % 2";
const PAIRED_MARK = "(item \\div 2) % 3";
const MIXED_MARK = 'IF item % 5 = 0 THEN "five" ELSE item % 2';

const LIVE_FANNING_SPECS: [string, string, string, string][] = [
  ["a property that holds", NUMBER_MARK, "TRUE", "(depth = 1) ~> (depth # 1)"],
  ["a broken property", NUMBER_MARK, "TRUE", "(value = 6) ~> (depth = 3 /\\ value % 7 = 1)"],
  ["a property of steps", NUMBER_MARK, "TRUE", "[]<><<depth' < depth>>_vars"],
  ["a property of every step", NUMBER_MARK, "TRUE", "[][depth' # depth]_vars"],
  ["a broken property of every step", NUMBER_MARK, "TRUE", "[][value' % 997 # 42]_vars"],
  [
    "a property of every step that fails to evaluate",
    NUMBER_MARK,
    "TRUE",
    "[][1 \\div ((value' % 997) - 42) # 7]_vars",
  ],
  ["a broken invariant", NUMBER_MARK, "~(depth = 3 /\\ value % 997 = 42)", "[]<>(depth # 1)"],
  ["a property that repeated steps keep", PAIRED_MARK, "TRUE", "(depth = 1) ~> (depth # 1)"],
  ["a property that repeated steps break", PAIRED_MARK, "TRUE", "(value = 6) ~> (mark = 2)"],
  ["a property of repeated steps", PAIRED_MARK, "TRUE", "[]<><<mark' > mark>>_vars"],
  ["a property that a repeated step breaks", PAIRED_MARK, "TRUE", "[][value' % 997 # 42]_vars"],
  ["values that can't be compared", MIXED_MARK, "TRUE", "(depth = 1) ~> (depth # 1)"],
  ["steps between values that can't be compared", MIXED_MARK, "TRUE", "[]<><<mark' # 1>>_mark"],
];

const WITHOUT_TIMED_CHECKS = ["-lncheck", "final"];

const FAST_CLOCK = `--import=data:text/javascript,${encodeURIComponent(
  "const now = performance.now.bind(performance); performance.now = () => now() * 50;",
)}`;

const SLOW_CLOCK = `--import=data:text/javascript,${encodeURIComponent(
  "const now = performance.now.bind(performance); performance.now = () => now() / 1000;",
)}`;

const FAST_DATE = `--import=data:text/javascript,${encodeURIComponent(
  "const now = Date.now; const start = now(); Date.now = () => start + (now() - start) * 10;",
)}`;

const run = (
  helpers: number,
  file = "M.tla",
  workers = 1,
  rules = "1",
  nodeOptions = "",
  checks = WITHOUT_TIMED_CHECKS,
) => {
  const result = spawnSync(
    process.execPath,
    [CLI, "-workers", String(workers), "-fp", "0", "-seed", "1", "-noTE", ...checks, file],
    {
      cwd: DIRECTORY,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        NODE_DEBUG: "worker",
        NODE_OPTIONS: nodeOptions,
        TLA_TS_RULES: rules,
        TLA_TS_SECOND_THREAD: String(helpers),
      },
    },
  );
  return {
    status: result.status,
    output: result.stdout,
    lines: result.stdout
      .split("\n")
      .filter((line) => !/^(?:Running|Starting|Finished|Progress)|\d\d:\d\d:\d\d/.test(line)),
    graphSizes: Array.from(
      result.stdout.matchAll(/complete state space with (\d+) total/g),
      (match) => match[1],
    ),
    threads: result.stderr.split("instantiating Worker").length - 1,
  };
};

afterAll(() => {
  rmSync(DIRECTORY, { recursive: true });
});

describe.each([1, 2])("%i more threads for one worker", (helpers) => {
  it.each(CASES)("reports %s as one thread does", (_name, next, invariant) => {
    writeFileSync(join(DIRECTORY, "M.tla"), getSpec(next, invariant));
    writeFileSync(join(DIRECTORY, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const expected = run(0);
    const result = run(helpers);
    expect(result.threads).toBe(expected.threads + helpers);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.lines.join("\n")).toMatch(/\d+ states generated/);
  });

  it.each(SPECS)("reports %s as one thread does", (name, spec, invariant) => {
    writeFileSync(join(DIRECTORY, "M.tla"), spec.replace("INVARIANT_HERE", invariant));
    writeFileSync(join(DIRECTORY, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const expected = run(0);
    const result = run(helpers);
    if (/records/.test(name)) expect(result.threads).toBe(expected.threads + helpers);
    else expect(result.threads).toBeGreaterThanOrEqual(expected.threads + helpers);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.lines.join("\n")).toMatch(/\d+ states generated/);
  });

  it.each(INVARIANTS)("reports %s as one thread does", (_name, invariant) => {
    writeFileSync(
      join(DIRECTORY, "M.tla"),
      INITIAL.replace("INVARIANT_HERE", () => invariant),
    );
    writeFileSync(join(DIRECTORY, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const expected = run(0);
    const result = run(helpers);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.threads).toBeGreaterThan(expected.threads);
    const several = run(0, "M.tla", 2);
    expect(several.status).toBe(expected.status);
    expect(several.lines.filter((line) => /^(?:Error|\/\\)/u.test(line))).toEqual(
      expected.lines.filter((line) => /^(?:Error|\/\\)/u.test(line)),
    );
  });

  it.each(PROPERTIES)("reports %s as one thread does", (_name, next, property) => {
    const spec = getSpec(next, "TRUE").replace("====", `Property == ${property}\n====`);
    writeFileSync(join(DIRECTORY, "M.tla"), spec.replaceAll("60", "35"));
    writeFileSync(join(DIRECTORY, "M.cfg"), "SPECIFICATION Fair\nPROPERTY Property\n");
    const expected = run(0);
    const result = run(helpers);
    expect(result.threads).toBe(expected.threads + helpers);
    expect(result.graphSizes).toEqual(expected.graphSizes);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.lines.join("\n")).toMatch(/\d+ states generated/);
  });
});

it.each([1, 4])(
  "reports a violation that the first periodic check finds with %i workers",
  (workers) => {
    const spec = getSpec(NEXT, "TRUE").replace("====", "Property == <>(x = 100)\n====");
    writeFileSync(join(DIRECTORY, "M.tla"), spec);
    writeFileSync(join(DIRECTORY, "M.cfg"), "INIT Init\nNEXT Next\nPROPERTY Property\n");
    const result = run(1, "M.tla", workers, "1", FAST_DATE, []);
    expect(result.threads).toBeGreaterThan(0);
    expect(result.output.split("for the current state space").length - 1).toBe(1);
    expect(result.output).toContain("Temporal property Property was violated.");
    expect(result.output).toMatch(/[1-9]\d* states left on queue/);
    expect(result.status).toBe(13);
  },
);

describe.each([
  [1, 2],
  [1, 3],
  [1, 4],
  [2, 4],
])("%i more threads for %i workers", (helpers, workers) => {
  it.each(SPECS)("report %s as one thread does", (_name, spec, invariant) => {
    writeFileSync(join(DIRECTORY, "M.tla"), spec.replace("INVARIANT_HERE", invariant));
    writeFileSync(join(DIRECTORY, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const expected = run(0);
    const result = run(helpers, "M.tla", workers);
    expect(result.threads).toBeGreaterThanOrEqual(workers);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
  });

  it.each(PROPERTIES)("report %s as one thread does", (_name, next, property) => {
    const spec = getSpec(next, "TRUE").replace("====", `Property == ${property}\n====`);
    writeFileSync(join(DIRECTORY, "M.tla"), spec.replaceAll("60", "35"));
    writeFileSync(join(DIRECTORY, "M.cfg"), "SPECIFICATION Fair\nPROPERTY Property\n");
    const expected = run(0);
    const result = run(helpers, "M.tla", workers);
    const cores = availableParallelism();
    const added = cores > 4 ? Math.max(helpers, Math.min(workers, cores - 2)) : helpers;
    expect(result.threads).toBeGreaterThanOrEqual(expected.threads + added);
    expect(result.graphSizes).toEqual(expected.graphSizes);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
  });
});

describe("a thread that expands states while it waits for its helpers", () => {
  it.each([
    ["records found on the way", RECORDS.replace("x < 14", "x < 18"), "Cardinality(sent) <= 3"],
    ["a few records", FEW_RECORDS, "Cardinality(sent) <= 5"],
    ["a broken invariant of a few records", FEW_RECORDS, "Cardinality(sent) < 5 \\/ x + y < 70"],
    ["sets", SETS, "Cardinality(seen) + Cardinality(names) <= 5"],
  ])("reports %s as one thread does", (_name, spec, invariant) => {
    writeFileSync(join(DIRECTORY, "M.tla"), spec.replace("INVARIANT_HERE", invariant));
    writeFileSync(join(DIRECTORY, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const expected = run(0);
    for (const workers of [1, 2, 3]) {
      const result = run(1, "M.tla", workers, "1", FAST_CLOCK);
      expect(result.lines).toEqual(expected.lines);
      expect(result.status).toBe(expected.status);
    }
  });
});

describe("states with a few or many successors", () => {
  it.each(FANNING_SPECS)("are searched for %s in batches as one by one", (_name, invariant) => {
    writeFileSync(join(DIRECTORY, "M.tla"), FANNING.replace("INVARIANT_HERE", invariant));
    writeFileSync(join(DIRECTORY, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const expected = run(0, "M.tla", 1, "0");
    expect(expected.lines.join("\n")).toMatch(/\d+ states generated/);
    for (const result of [run(0), run(1), run(2), run(1, "M.tla", 2), run(2, "M.tla", 4)]) {
      expect(result.lines).toEqual(expected.lines);
      expect(result.status).toBe(expected.status);
    }
  });
});

describe.each(["", "CONSTRAINT Limit\n"])("steps to a few or many states with %j", (constraint) => {
  it.each(LIVE_FANNING_SPECS)(
    "are searched for %s in batches as one by one",
    (_name, mark, invariant, property) => {
      const spec = LIVE_FANNING.replace("MARK_HERE", () => mark)
        .replace("INVARIANT_HERE", () => invariant)
        .replace("PROPERTY_HERE", () => property);
      writeFileSync(join(DIRECTORY, "M.tla"), spec);
      writeFileSync(
        join(DIRECTORY, "M.cfg"),
        `SPECIFICATION Spec\nINVARIANT Inv\nPROPERTY Property\n${constraint}`,
      );
      const expected = run(0, "M.tla", 1, "0");
      expect(expected.lines.join("\n")).toMatch(/\d+ states generated/);
      for (const result of [run(0), run(1), run(2, "M.tla", 4)]) {
        expect(result.graphSizes).toEqual(expected.graphSizes);
        expect(result.lines).toEqual(expected.lines);
        expect(result.status).toBe(expected.status);
      }
    },
  );
});

describe("states of packed functions", () => {
  it.each(PACKED_SPECS)("are searched for %s in batches as one by one", (_name, invariant) => {
    writeFileSync(join(DIRECTORY, "M.tla"), PACKED.replace("INVARIANT_HERE", invariant));
    writeFileSync(
      join(DIRECTORY, "M.cfg"),
      "CONSTANT Limit = 3\nINIT Init\nNEXT Next\nINVARIANT Inv\n",
    );
    const expected = run(0, "M.tla", 1, "0");
    expect(expected.lines.join("\n")).toMatch(/\d+ states generated/);
    for (const result of [run(0), run(1), run(2), run(1, "M.tla", 2), run(2, "M.tla", 4)]) {
      expect(result.lines).toEqual(expected.lines);
      expect(result.status).toBe(expected.status);
    }
  });
});

describe("a property of steps whose action", () => {
  it.each(REFINING_PROPERTIES)("%s", (_name, property, status) => {
    const spec = REFINING.replace("PROPERTY_HERE", property);
    writeFileSync(join(DIRECTORY, "M.tla"), spec);
    writeFileSync(join(DIRECTORY, "M.cfg"), "SPECIFICATION Spec\nPROPERTY Property\n");
    const expected = run(0, "M.tla", 1, "0");
    expect(expected.status).toBe(status);
    for (const result of [run(0), run(1), run(1, "M.tla", 2)]) {
      expect(result.lines).toEqual(expected.lines);
      expect(result.status).toBe(expected.status);
    }
  });
});

describe.each([1, 4])("packed states under a constraint with %i workers", (workers) => {
  it.each(CONSTRAINED_SPECS)("are searched for %s as one by one", (_name, invariant, limit) => {
    const spec = HASHED.replace("INVARIANT_HERE", invariant);
    writeFileSync(join(DIRECTORY, "M.tla"), spec.replace("====", `Limit == ${limit}\n====`));
    writeFileSync(
      join(DIRECTORY, "M.cfg"),
      "INIT Init\nNEXT Next\nINVARIANT Inv\nCONSTRAINT Limit\n",
    );
    const expected = run(0, "M.tla", 1, "0");
    const result = run(1, "M.tla", workers, "1", FAST_CLOCK);
    expect(result.threads).toBeGreaterThan(expected.threads);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.lines.join("\n")).toMatch(/\d+ states generated/);
  });
});

describe("states that hold sets by their hash", () => {
  it.each(HASHED_SPECS)("are shared with a second thread for %s", (_name, invariant) => {
    writeFileSync(join(DIRECTORY, "M.tla"), HASHED.replace("INVARIANT_HERE", invariant));
    writeFileSync(join(DIRECTORY, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const expected = run(0, "M.tla", 1, "0");
    const result = run(1, "M.tla", 1, "1", FAST_CLOCK);
    expect(result.threads).toBeGreaterThan(expected.threads);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.lines.join("\n")).toMatch(/\d+ states generated/);
  });
});

describe.each(KEYS)("more threads for one worker under %s", (key) => {
  it.each(HIDING_PROPERTIES)("reports %s as one thread does", (_name, property) => {
    writeFileSync(join(DIRECTORY, "M.tla"), HIDING.replace("PROPERTY_HERE", property));
    writeFileSync(
      join(DIRECTORY, "M.cfg"),
      `SPECIFICATION Spec\nCONSTANTS Names = {a, b, c, d}\n${key}\nPROPERTY Property\nCHECK_DEADLOCK FALSE\n`,
    );
    const expected = run(0);
    const result = run(2);
    expect(result.threads).toBeGreaterThan(expected.threads);
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.lines.join("\n")).toMatch(
      /\d+ states generated|Failed to recover the next state/,
    );
  });
});

describe("more threads for one worker of a program", () => {
  it.each(PROGRAMS)("reports %s of a program as one thread does", (_name, failure, invariant) => {
    writeFileSync(join(DIRECTORY, "P.ts"), getProgram(failure, invariant));
    const expected = run(0, "P.ts");
    const result = run(1, "P.ts");
    expect(result.lines).toEqual(expected.lines);
    expect(result.status).toBe(expected.status);
    expect(result.lines.join("\n")).toMatch(/\d+ states generated/);
  });

  it.each(GROWING_SPECS)("counts the states once with %s", (_name, guard, invariant) => {
    const spec = GROWING.replace("GUARD_HERE", guard).replace("INVARIANT_HERE", invariant);
    writeFileSync(join(DIRECTORY, "M.tla"), spec);
    writeFileSync(
      join(DIRECTORY, "M.cfg"),
      "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE\n",
    );
    const expected = run(0);
    expect(expected.lines.join("\n")).toMatch(/\d+ states generated/);
    for (const result of [run(1), run(2), run(0, "M.tla", 4), run(0, "M.tla", 4, "0")]) {
      expect(result.lines).toEqual(expected.lines);
      expect(result.status).toBe(expected.status);
    }
  });

  it.each([
    [
      "counts",
      GROWING.replace("GUARD_HERE", GROWING_SPECS[0][1]).replace("INVARIANT_HERE", "TRUE"),
    ],
    ["asks for", ASKING],
  ])("gives the other threads a late record that a spec %s", (_name, spec) => {
    writeFileSync(join(DIRECTORY, "M.tla"), spec);
    writeFileSync(
      join(DIRECTORY, "M.cfg"),
      "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE\n",
    );
    const expected = run(0);
    expect(expected.lines.join("\n")).toMatch(/\d+ states generated/);
    for (const helpers of [1, 2]) {
      const result = run(helpers, "M.tla", 1, "1", SLOW_CLOCK);
      expect(result.threads).toBeGreaterThan(expected.threads);
      expect(result.lines).toEqual(expected.lines);
      expect(result.status).toBe(expected.status);
    }
  });
});
