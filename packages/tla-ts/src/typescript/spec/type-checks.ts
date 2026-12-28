import ts from "@typescript/typescript6";

export interface WrittenType {
  term: string;
  written: string;
}

interface CheckedParameter extends WrittenType {
  name: string;
  line: number;
  index: number;
  isRest: boolean;
}

interface SettledType extends WrittenType {
  unpromised: string;
}

interface CheckedReturn {
  returned: WrittenType | undefined;
  settled: SettledType | undefined;
}

interface CheckedFunction extends CheckedReturn {
  name: string;
  file: string;
  line: number;
  returnLine: number;
  parameters: CheckedParameter[];
}

interface CheckedCast extends WrittenType {
  file: string;
  line: number;
}

export interface FileTypeChecks {
  functions: Map<number, number>;
  returnLines: Map<number, number>;
  casts: Map<number, number>;
}

export interface TypeChecks {
  definitions: string[];
  functions: CheckedFunction[];
  casts: CheckedCast[];
  unsettled: string[];
  files: Map<string, FileTypeChecks>;
}

export interface ProgramTypeChecks {
  files: ReadonlyMap<string, FileTypeChecks>;
  prelude: string[];
}

export const TYPE_CHECK_STEPS = String.raw`\* The record after of an object, with the ids that its record before kept in place of its own.
Unmarked(before, after) ==
  IF "typeChecks" \notin DOMAIN after.slots THEN after
  ELSE IF "typeChecks" \in DOMAIN before.slots THEN [after EXCEPT !.slots.typeChecks = before.slots.typeChecks]
  ELSE [after EXCEPT !.slots = [k \in DOMAIN after.slots \ {"typeChecks"} |-> after.slots[k]]]
\* IsChanged of a check's call r, which may leave ids in promises that existed as it started.
CheckedIsChanged(s, r) ==
  /\ r.s.written
  /\ ~(/\ CheckKept(s, [r.s EXCEPT !.objs = s.objs])
       /\ HeapKept(s.objs, r.s.objs, s.writeMark.objects, LAMBDA o, after : o = after \/ WeakKept(o, Unmarked(o, after), s.writeMark.objects)))
\* ChangedOf, whose step also keeps the ids that r left in promises that existed.
CheckedChangedOf(s, r) == IF r.s.written /\ ~CheckKept(s, r.s) THEN {StepEnd(r.s)} ELSE {}`;

export const TYPE_CHECK_REPLACEMENTS = ["FulfillPromise", "RejectPromise"];

interface TypeCheckOptions {
  sourceFiles: readonly ts.SourceFile[];
  getPath: (fileName: string) => string;
  getWrittenType: (node: ts.TypeNode, isOptional: boolean) => WrittenType | undefined;
  getElementType: (node: ts.TypeNode) => WrittenType | undefined;
  getReturn: (node: ts.SignatureDeclaration) => CheckedReturn;
  isUnsettled: (node: ts.SignatureDeclaration) => boolean;
}

export const getFunctionPosition = (node: ts.Node, sourceFile: ts.SourceFile) =>
  ts.isArrowFunction(node)
    ? node.equalsGreaterThanToken.getStart(sourceFile)
    : ts.isFunctionLike(node) && "body" in node && node.body !== undefined
      ? node.body.getStart(sourceFile)
      : undefined;

const CAST_KEY_BASE = 2 ** 26;

export const getCastKey = (start: number, end: number) => start * CAST_KEY_BASE + end;

const isCast = (node: ts.Node): node is ts.AsExpression | ts.TypeAssertion =>
  ts.isAsExpression(node) || ts.isTypeAssertionExpression(node);

const getCastExpression = (node: ts.Expression): ts.Expression =>
  isCast(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)
    ? getCastExpression(node.expression)
    : node;

const getOwnName = (node: ts.Node): string => {
  const name = ts.isFunctionLike(node) ? node.name : undefined;
  if (name !== undefined) {
    const owner = node.parent;
    return ts.isClassLike(owner) && owner.name !== undefined
      ? `${owner.name.text}.${name.getText()}`
      : name.getText();
  }
  if (ts.isConstructorDeclaration(node)) return `new ${node.parent.name?.text ?? "a class"}`;
  const parent = node.parent;
  return ts.isVariableDeclaration(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isPropertyDeclaration(parent)
    ? parent.name.getText()
    : "a function";
};

export const collectTypeChecks = (options: TypeCheckOptions): TypeChecks => {
  const checks: TypeChecks = {
    definitions: [],
    functions: [],
    casts: [],
    unsettled: [],
    files: new Map(),
  };
  for (const sourceFile of options.sourceFiles) {
    const file: FileTypeChecks = { functions: new Map(), returnLines: new Map(), casts: new Map() };
    const fileName = sourceFile.fileName.slice(sourceFile.fileName.lastIndexOf("/") + 1);
    const getLine = (position: number) =>
      sourceFile.getLineAndCharacterOfPosition(position).line + 1;
    const addReturns = (node: ts.Node): void => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isReturnStatement(node)) {
        file.returnLines.set(node.getStart(sourceFile), getLine(node.getStart(sourceFile)));
      }
      ts.forEachChild(node, addReturns);
    };
    const addFunction = (node: ts.SignatureDeclaration, position: number, body: ts.Node) => {
      const parameters = node.parameters
        .filter((parameter) => parameter.name.getText(sourceFile) !== "this")
        .flatMap((parameter, index) => {
          const type = parameter.type ?? ts.getJSDocType(parameter);
          if (type === undefined) return [];
          const isRest = parameter.dotDotDotToken !== undefined;
          const isOptional =
            parameter.questionToken !== undefined || parameter.initializer !== undefined;
          const written = isRest
            ? options.getElementType(type)
            : options.getWrittenType(type, isOptional);
          return written === undefined
            ? []
            : [
                {
                  ...written,
                  name: parameter.name.getText(sourceFile),
                  line: getLine(parameter.getStart(sourceFile)),
                  index: index + 1,
                  isRest,
                },
              ];
        });
      const checked = options.getReturn(node);
      const isReturnChecked = checked.returned !== undefined || checked.settled !== undefined;
      const line = getLine(node.getStart(sourceFile));
      if (options.isUnsettled(node)) {
        checks.unsettled.push(`${getOwnName(node)} (${fileName}:${line})`);
      }
      if (parameters.length === 0 && !isReturnChecked) return;
      const isAsync =
        ts.canHaveModifiers(node) &&
        ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ===
          true;
      checks.functions.push({
        name: getOwnName(node),
        file: fileName,
        line,
        returnLine: isAsync
          ? line
          : getLine(ts.isBlock(body) ? body.end - 1 : body.getStart(sourceFile)),
        parameters,
        ...checked,
      });
      file.functions.set(position, checks.functions.length);
      const isGenerator = "asteriskToken" in node && node.asteriskToken !== undefined;
      if (isReturnChecked && !isAsync && !isGenerator) addReturns(body);
    };
    const visit = (node: ts.Node): void => {
      const position = getFunctionPosition(node, sourceFile);
      if (position !== undefined && ts.isFunctionLike(node) && "body" in node && node.body) {
        addFunction(node, position, node.body);
      }
      if (isCast(node) && !ts.isConstTypeReference(node.type)) {
        const expression = getCastExpression(node.expression);
        const key = getCastKey(expression.getStart(sourceFile), expression.end);
        const written = file.casts.has(key) ? undefined : options.getWrittenType(node.type, false);
        if (written !== undefined) {
          checks.casts.push({
            ...written,
            file: fileName,
            line: getLine(node.getStart(sourceFile)),
          });
          file.casts.set(key, checks.casts.length);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    checks.files.set(options.getPath(sourceFile.fileName), file);
  }
  return checks;
};

const getTypeRecord = (type: WrittenType) =>
  `type |-> ${type.term}, written |-> ${JSON.stringify(type.written)}`;

export const moveTypeChecks = (
  checks: TypeChecks,
  path: string,
  fileName: string,
  getMoved: (position: number) => number,
): TypeChecks => {
  const file = checks.files.get(path);
  if (file === undefined) return checks;
  const move = (map: ReadonlyMap<number, number>) =>
    new Map([...map].map((entry) => [getMoved(entry[0]), entry[1]] as const));
  const moved = {
    functions: move(file.functions),
    returnLines: move(file.returnLines),
    casts: new Map(
      [...file.casts].map((entry) => [
        getCastKey(
          getMoved(Math.floor(entry[0] / CAST_KEY_BASE)),
          getMoved(entry[0] % CAST_KEY_BASE),
        ),
        entry[1],
      ]),
    ),
  };
  return { ...checks, files: new Map([...checks.files, [path, moved], [fileName, moved]]) };
};

export const getTypeCheckSteps = (checks: TypeChecks) => [
  ...checks.definitions,
  `FunctionTypes == <<${checks.functions
    .map(
      (checked) =>
        `[name |-> ${JSON.stringify(checked.name)}, file |-> ${JSON.stringify(checked.file)}, line |-> ${checked.line}, returnLine |-> ${checked.returnLine}, parameters |-> <<${checked.parameters
          .map(
            (parameter) =>
              `[name |-> ${JSON.stringify(parameter.name)}, line |-> ${parameter.line}, index |-> ${parameter.index}, isRest |-> ${parameter.isRest ? "TRUE" : "FALSE"}, ${getTypeRecord(parameter)}]`,
          )
          .join(
            ", ",
          )}>>, returned |-> <<${checked.returned === undefined ? "" : `[${getTypeRecord(checked.returned)}]`}>>, settled |-> <<${checked.settled === undefined ? "" : `[${getTypeRecord(checked.settled)}, unpromised |-> ${checked.settled.unpromised}]`}>>]`,
    )
    .join(",\n  ")}>>`,
  `CastTypes == <<${checks.casts
    .map(
      (cast) => `[at |-> ${JSON.stringify(`${cast.file}:${cast.line}`)}, ${getTypeRecord(cast)}]`,
    )
    .join(",\n  ")}>>`,
  String.raw`\* Whether Shown can print v: a primitive, or an array or object that holds only such values.
RECURSIVE IsPrinted(_, _, _)
IsPrinted(s, v, depth) ==
  IF ~IsObject(v) THEN v.type \notin {"symbol", "bigint"}
  ELSE depth < 8 /\ O(s, v).class \in {"array", "ordinary"} /\ \A k \in Range(OwnKeysOf(O(s, v))) :
    LET d == OrdinaryGetOwnProperty(O(s, v), k) IN IsDataDescriptor(d) /\ IsPrinted(s, d.value, depth + 1)
\* How a failure names v, a value outside the type whose term is t, and the part of it that is wrong.
PrintedText(s, v, t) ==
  (IF IsObject(v) /\ IsPrinted(s, v, 0) THEN ToString(Shown(s, v, 0)) ELSE ReturnedText(s, v)) \o StrayText(s, v, t, "")
PrintedArguments(s, args) == [i \in DOMAIN args |-> IF IsPrinted(s, args[i], 0) THEN Shown(s, args[i], 0) ELSE ReturnedText(s, args[i])]
\* The line of the compiled code that made the innermost call, or that of parameter p of the function checked where a built-in or the check itself made it.
CalledLine(s, checked, p) ==
  LET site == IF s.callers = Null THEN <<>> ELSE s.callers.site
  IN IF site = <<>> THEN checked.file \o ":" \o ToString(p.line) ELSE ProgramFileName(PositionFile(site)) \o ":" \o ToString(site[3])
\* The program's state where args hold the types that function id writes for its parameters.
ArgumentsChecked(s, args, id) ==
  LET checked == FunctionTypes[id]
      IsHeld(p, i) == IsOfType(s, Arg(args, i), p.type)
      lies == {<<j, i>> \in (DOMAIN checked.parameters) \X (1..Len(args)) :
                 LET p == checked.parameters[j] IN (i = p.index \/ (p.isRest /\ i > p.index)) /\ ~IsHeld(p, i)}
             \cup {<<j, checked.parameters[j].index>> : j \in {k \in DOMAIN checked.parameters :
                 LET p == checked.parameters[k] IN ~p.isRest /\ p.index > Len(args) /\ ~IsHeld(p, p.index)}}
  IN IF lies = {} THEN s ELSE
     LET lie == CHOOSE l \in lies : \A other \in lies : l[2] <= other[2]
         p == checked.parameters[lie[1]]
     IN Assert(FALSE, <<checked.name \o " is called with " \o PrintedText(s, Arg(args, lie[2]), p.type) \o (IF p.isRest THEN ", outside the type of an element of " \o p.written \o ", its parameter " ELSE ", outside the type " \o p.written \o " of its parameter ") \o p.name,
          [function |-> checked.name, arguments |-> PrintedArguments(s, args), at |-> CalledLine(s, checked, p)]>>)
\* What a failure says of v, a value outside the type that the function checked returns or settles to.
ReturnText(s, v, checked, type, verb) ==
  checked.name \o verb \o PrintedText(s, v, type.type) \o ", outside its return type " \o type.written
\* The value that a call r returns.
ReturnedValue(r) == IF r.c.type = "return" THEN r.c.value ELSE Undefined
\* What a call r of the function checked with args returns, where v holds type.
ReturnHeld(r, args, checked, v, type) ==
  IF IsOfType(r.s, v, type.type) THEN r ELSE
  LET line == IF r.c.type = "return" /\ r.c.target # Empty THEN r.c.target[1] ELSE checked.returnLine
  IN Assert(FALSE, <<ReturnText(r.s, v, checked, type, " returns "),
       [function |-> checked.name, arguments |-> PrintedArguments(r.s, args), at |-> checked.file \o ":" \o ToString(line)]>>)
\* The result r of a call of function id with args, whose promise holds the type that the function writes for it, or keeps id until it settles.
SettledChecked(r, args, id) ==
  LET checked == FunctionTypes[id]
      v == ReturnedValue(r)
  IN IF checked.settled = <<>> \/ r.c.type = "throw" \/ IsExiting(r.s) THEN r
     ELSE IF ~IsPromise(r.s, v) \/ IsOfType(r.s, v, checked.settled[1].unpromised) THEN r ELSE
     LET slots == Slots(r.s, v)
         ids == IF "typeChecks" \in DOMAIN slots THEN slots.typeChecks ELSE {}
     IN CASE slots.state = "fulfilled" -> ReturnHeld(r, args, checked, slots.result, checked.settled[1])
          [] slots.state = "pending" -> [r EXCEPT !.s = SetSlots(r.s, v, [typeChecks |-> ids \cup {id}])]
          [] OTHER -> r
\* What a call of function id with args returns, r, where it holds the function's return type.
ReturnChecked(r, args, id) ==
  LET checked == FunctionTypes[id]
  IN IF checked.returned = <<>> \/ r.c.type = "throw" \/ IsExiting(r.s) THEN SettledChecked(r, args, id)
     ELSE SettledChecked(ReturnHeld(r, args, checked, ReturnedValue(r), checked.returned[1]), args, id)
\* SettlePromise for a promise that may keep the ids of the functions that returned it.
CheckedSettle(s, promise, state, value) ==
  LET slots == Slots(s, promise) IN
  IF "typeChecks" \notin DOMAIN slots THEN SettlePromise(s, promise, state, value) ELSE
  LET kept == [k \in DOMAIN slots \ {"typeChecks"} |-> slots[k]]
      wrong == IF state = "rejected" THEN {} ELSE {id \in slots.typeChecks : ~IsOfType(s, value, FunctionTypes[id].settled[1].type)}
  IN IF wrong = {}
     THEN SettlePromise(SetO(s, promise, [O(s, promise) EXCEPT !.slots = kept]), promise, state, value)
     ELSE LET checked == FunctionTypes[CHOOSE id \in wrong : \A other \in wrong : id <= other] IN
          Assert(FALSE, <<ReturnText(s, value, checked, checked.settled[1], " returned a promise that later settled to "),
            [function |-> checked.name, at |-> checked.file \o ":" \o ToString(checked.line)]>>)
CheckedFulfillPromise(s, promise, value) == CheckedSettle(s, promise, "fulfilled", value)
CheckedRejectPromise(s, promise, reason) == CheckedSettle(s, promise, "rejected", reason)
\* The value r of the expression that cast id casts, where it holds the type that the cast writes.
CastChecked(r, id) ==
  LET cast == CastTypes[id] IN
  IF IsOfType(r.s, Val(r), cast.type) THEN r ELSE
  Assert(FALSE, <<PrintedText(r.s, Val(r), cast.type) \o " is cast to " \o cast.written \o ", a type that it is outside", [at |-> cast.at]>>)`,
];
