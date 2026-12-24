import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";

const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../../ecmascript");

const loadModule = (name: string) => {
  const path = join(ECMASCRIPT_DIRECTORY, `${name}.tla`);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
};

const LIMIT_TEXT =
  "tla-ts can't tell where V8 throws RangeError for an array longer than 134217728 with more than 8388608 elements";

const checkArray = (buckets: number, length: number, expression: string) =>
  check({
    source: `---- MODULE ElementsCheck ----
EXTENDS JS
VARIABLE x
Array ==
  LET made == PutProp(MakeObject(Null, "array", [none |-> TRUE]), SV("length"), DataDesc(IntV(${length}), TRUE, FALSE, FALSE))
      o == PutProp(made, SV("0"), DataDesc(IntV(0), TRUE, TRUE, TRUE))
  IN [o EXCEPT !.props = @ @@ [b \\in 0..${buckets - 1} |-> <<>>]]
State == [objs |-> HeapAppend([size |-> 0, pages |-> <<>>], Array), envs |-> [size |-> 0], envsHeld |-> 0]
Init == x = 0 /\\ Assert(Val(${expression}) = True, "refused")
Next == UNCHANGED x
====`,
    config: "INIT Init\nNEXT Next\nCONSTANTS None = None\nEmpty = Empty\nAbsent = Absent\n",
    loadModule,
  });

const STORE =
  "ArrayDefineOwnProperty(State, Obj(1), Index(NumFromInt(134217728)), DataDesc(IntV(1), TRUE, TRUE, TRUE))";
const OVERWRITE =
  'ArrayDefineOwnProperty(State, Obj(1), SV("0"), DataDesc(IntV(1), TRUE, TRUE, TRUE))';
const LENGTH = "ArraySetLength(State, Obj(1), DataDesc(IntV(134217729), TRUE, FALSE, FALSE))";

describe("stops at an array longer than 2^27 whose index buckets may hold more than 2^23 elements", () => {
  it("stops before a store past 2^27 into 83886 index buckets", async () => {
    expect((await checkArray(83886, 134217728, STORE)).failure?.message).toContain(LIMIT_TEXT);
  });

  it("stores past 2^27 into 83885 index buckets", async () => {
    expect((await checkArray(83885, 134217728, STORE)).status).toBe("success");
  });

  it("overwrites an element of an array longer than 2^27 in 83886 index buckets", async () => {
    expect((await checkArray(83886, 134217729, OVERWRITE)).status).toBe("success");
  });

  it("stops before a length past 2^27 for 83886 index buckets", async () => {
    expect((await checkArray(83886, 8388600, LENGTH)).failure?.message).toContain(LIMIT_TEXT);
  });

  it("sets a length past 2^27 for 83885 index buckets", async () => {
    expect((await checkArray(83885, 8388500, LENGTH)).status).toBe("success");
  });
});
