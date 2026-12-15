import { foldNames } from "./library";

export const IO_MODULE = "tla-ts:io";

export const IO_MODEL = `const open = [];
export const request = (label, effect) =>
  new Promise((resolve, reject) => {
    open.push({ label: String(label), effect, resolve, reject });
  });
export const complete = (index) => {
  const done = open.splice(index, 1)[0];
  try {
    done.resolve(done.effect());
  } catch (error) {
    done.reject(error);
  }
};
export const getLabels = () => open.map((pending) => pending.label);
`;

export const IO_DRIVER = {
  start: "$tlaTsIoStart",
  complete: "$tlaTsIoComplete",
  labels: "$tlaTsIoLabels",
  failure: "$tlaTsIoFailure",
};

export const getIoDriverCode = (
  entries: number,
  limit: number,
) => `import { complete as ${IO_DRIVER.complete}, getLabels as ${IO_DRIVER.labels} } from ${JSON.stringify(IO_MODULE)};
const $tlaTsIoRunning = [${Array.from({ length: entries }, () => "0").join(", ")}];
const $tlaTsIoFailures = [];
const ${IO_DRIVER.start} = (index, entry, ...args) => {
  if ($tlaTsIoRunning[index] === ${limit}) return;
  $tlaTsIoRunning[index] += 1;
  entry(...args).then(
    () => {
      $tlaTsIoRunning[index] -= 1;
    },
    (reason) => {
      $tlaTsIoRunning[index] -= 1;
      $tlaTsIoFailures.push({ reason });
    },
  );
};
const ${IO_DRIVER.failure} = () => ($tlaTsIoFailures.length === 0 ? undefined : $tlaTsIoFailures.shift());`;

export const IO_LOAD = foldNames(String.raw`IoThrower(r) ==
  LET o == O(r.s, r.c.value)
      trace == o.slots.trace
      top == IF "at" \in DOMAIN trace THEN trace.at ELSE trace.callers.site
  IN IF top = <<>> THEN Empty ELSE HostFilePath(PositionFile(top))
IoLoad(s) ==
  LET r == ApplyTo(RunProgram, s)
      thrower == IF IsObject(r.c.value) /\ O(r.s, r.c.value).class = "error" /\ "trace" \in DOMAIN O(r.s, r.c.value).slots
                 THEN IoThrower(r) ELSE Empty
  IN IF r.c.type # "throw" THEN r.s
     ELSE IF thrower = Empty THEN Assert(FALSE, "tla-ts can't load the service: a module throws " \o OutcomeText(r))
     ELSE Assert(FALSE, "tla-ts can't load the service: " \o UnitsToString(thrower) \o " throws " \o OutcomeText(r))`);

export const IO_STEPS = foldNames(String.raw`IoStart(s, index, name, args) ==
  LET f == CalledValue(s, name)
      g == IF IsAbrupt(f) THEN f ELSE BindingValue(f.s, N("${IO_DRIVER.start}"))
  IN IF IsAbrupt(g) THEN g ELSE
  LET r == Call(g.s, Val(g), Undefined, <<IntV(index), Val(f)>> \o args) IN
  IF IsAbrupt(r) THEN r ELSE ModelSettle(r)
RECURSIVE IoRejected(_)
IoRejected(s) ==
  LET f == Completed(ModelCall(s, N("${IO_DRIVER.failure}"), <<>>)) IN
  IF Val(f) = Undefined THEN f.s ELSE
  LET reason == Get(f.s, Val(f), SV("reason"))
      e == Abrupt(reason.s, Completion("throw", Val(reason), Empty))
  IN IF IoStops(e) THEN Assert(FALSE, OutcomeText(e)) ELSE IoRejected(reason.s)
IoSettled(r) ==
  IF IsExiting(r.s) THEN Assert(FALSE, "tla-ts can't check a service that calls process.exit")
  ELSE IF r.c.type = "throw" THEN Assert(FALSE, OutcomeText(r))
  ELSE LET s == IoRejected(r.s) IN IF s.written THEN {StepEnd(s)} ELSE {}
IoLabels(s) == LET r == Completed(ModelCall(s, N("${IO_DRIVER.labels}"), <<>>)) IN Shown(r.s, Val(r), 0)
IoComplete(a) == IoSettled(ModelCall(StepStart(a[1]), N("${IO_DRIVER.complete}"), <<IntV(a[2] - 1)>>))`);
