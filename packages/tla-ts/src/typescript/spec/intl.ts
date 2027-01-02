import ts from "@typescript/typescript6";
import type { IntlAgreement } from "./host-intl-agreement";
import { getCanonicalLocales, isAnyLocaleSupported } from "./locale-names";
import { HOST_BUILTINS } from "./host-builtins";
import { getUnitsOf, joinInHalves } from "./units";
import {
  decodeCodeUnits,
  parsePrintedUnits,
  formatValue,
  getSequenceElements,
  isModelValue,
  type Value,
} from "../../values";

type Validator = (value: unknown) => boolean;

interface ExtractedObjectProp {
  readonly name: string | null;
  readonly hasLiteral: boolean;
  readonly literalValue: unknown;
}

interface ExtractedObject {
  readonly sig: string;
  readonly props: readonly ExtractedObjectProp[];
}

interface Literals {
  strings: Set<string>;
  tagStrings: Set<string>;
  arguments: Set<string>;
  numbers: Map<string, number>;
  bigints: Set<string>;
  times: Set<number>;
  temporals: Map<string, object>;
  durations: Map<string, unknown>;
  lists: string[][];
  tagLists: string[][];
  objects: ExtractedObject[];
  locales: Map<string, (string | string[] | undefined)[]>;
  openLocales: Set<string>;
  tags: Set<string>;
  values: Set<string>;
}

interface Service {
  name: string;
  options: Record<string, Validator>;
  getConfig: (bag: Record<string, unknown>, resolved: Record<string, unknown>) => string;
  getMethods(
    object: object,
    literals: Literals,
    words: ReadonlySet<string>,
    most: number,
  ): Map<string, string | undefined> | undefined;
  callers: string[];
  encoders?: Record<string, (value: unknown) => string | undefined>;
}

interface PartsFormat {
  formatToParts(...values: unknown[]): object[];
}

interface RangeFormat extends PartsFormat {
  formatRangeToParts(start: unknown, end: unknown): object[];
}

interface LocaleInformation {
  resolvedOptions: () => Record<string, unknown>;
}

interface LocaleConstructor {
  new (locales: unknown, options: unknown): LocaleInformation;
  supportedLocalesOf: (locales: unknown, options: unknown) => string[];
}

const oneOfValuesMap = new WeakMap<Validator, readonly string[]>();
const isOneOf = (...values: string[]): Validator => {
  const set = new Set(values);
  const fn: Validator = (value) => set.has(String(value));
  oneOfValuesMap.set(fn, values);
  return fn;
};
const isInteger: Validator = (value) => Number.isInteger(value);
const isTypeSequence: Validator = (value) =>
  typeof value === "string" && /^[a-z0-9]{3,8}(?:-[a-z0-9]{3,8})*$/i.test(value);
const isBoolean: Validator = (value) => typeof value === "boolean";

const MATCHER = { localeMatcher: isOneOf("lookup", "best fit") };
const DIGITS = {
  minimumIntegerDigits: isInteger,
  minimumFractionDigits: isInteger,
  maximumFractionDigits: isInteger,
  minimumSignificantDigits: isInteger,
  maximumSignificantDigits: isInteger,
  roundingIncrement: isInteger,
  roundingMode: isOneOf(
    "ceil",
    "floor",
    "expand",
    "trunc",
    "halfCeil",
    "halfFloor",
    "halfExpand",
    "halfTrunc",
    "halfEven",
  ),
  roundingPriority: isOneOf("auto", "morePrecision", "lessPrecision"),
  trailingZeroDisplay: isOneOf("auto", "stripIfInteger"),
};

const MOST_BAGS_PER_LITERAL = 256;
const MOST_ENTRIES = 5000;
const MOST_COMPARES = 250_000;
const TABLE_SIZE = 200;
const SHARED_LENGTH = 40;

const getNumberKey = (value: number) => (Object.is(value, -0) ? "-0" : String(value));

// V8 throws an error of the built-in's own context, which instanceof doesn't match in another.
const getErrorName = (error: unknown) => String(Reflect.get(Object(error), "name"));

const isHostRejection = (error: unknown) =>
  ["RangeError", "TypeError", "SyntaxError"].includes(getErrorName(error));

const attempt = <Result>(run: () => Result) => {
  try {
    return run();
  } catch (error) {
    if (!isHostRejection(error)) throw error;
    return undefined;
  }
};

const OPERATORS: Record<number, (left: number, right: number) => number | string> = {
  [ts.SyntaxKind.PlusToken]: (left, right) => left + right,
  [ts.SyntaxKind.MinusToken]: (left, right) => left - right,
  [ts.SyntaxKind.AsteriskToken]: (left, right) => left * right,
  [ts.SyntaxKind.SlashToken]: (left, right) => left / right,
  [ts.SyntaxKind.PercentToken]: (left, right) => left % right,
  [ts.SyntaxKind.AsteriskAsteriskToken]: (left, right) => left ** right,
};
const NUMBER_CONSTANTS = new Set([
  "MAX_SAFE_INTEGER",
  "MIN_SAFE_INTEGER",
  "MAX_VALUE",
  "MIN_VALUE",
  "EPSILON",
  "POSITIVE_INFINITY",
  "NEGATIVE_INFINITY",
  "NaN",
]);

const getNumber = (text: string) => Number(text.replaceAll("_", ""));

const getLiteralValue = (node: ts.Expression): { value: unknown } | undefined => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return { value: node.text };
  }
  if (ts.isNumericLiteral(node)) return { value: getNumber(node.text) };
  if (ts.isBigIntLiteral(node))
    return { value: BigInt(node.text.slice(0, -1).replaceAll("_", "")) };
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    const operand = getLiteralValue(node.operand)?.value;
    return typeof operand === "bigint" || typeof operand === "number"
      ? { value: typeof operand === "bigint" ? -operand : -operand }
      : undefined;
  }
  if (ts.isParenthesizedExpression(node)) return getLiteralValue(node.expression);
  if (ts.isBinaryExpression(node) && Object.hasOwn(OPERATORS, node.operatorToken.kind)) {
    const left = getLiteralValue(node.left)?.value;
    const right = getLiteralValue(node.right)?.value;
    const isNumbers = typeof left === "number" && typeof right === "number";
    const isJoin =
      node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
      (typeof left === "string" || typeof left === "number") &&
      (typeof right === "string" || typeof right === "number");
    if (isNumbers) return { value: OPERATORS[node.operatorToken.kind](left, right) };
    return isJoin ? { value: `${left}${right}` } : undefined;
  }
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    return node.expression.text === "Number" && NUMBER_CONSTANTS.has(node.name.text)
      ? { value: Reflect.get(Number, node.name.text) }
      : undefined;
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) return { value: true };
  if (node.kind === ts.SyntaxKind.FalseKeyword) return { value: false };
  if (ts.isIdentifier(node)) {
    return node.text === "undefined"
      ? { value: undefined }
      : node.text === "Infinity"
        ? { value: Infinity }
        : node.text === "NaN"
          ? { value: Number.NaN }
          : undefined;
  }
  return undefined;
};

const getStringList = (node: ts.Expression) => {
  if (!ts.isArrayLiteralExpression(node)) return undefined;
  const values = node.elements.map((element) =>
    ts.isExpression(element) ? getLiteralValue(element)?.value : undefined,
  );
  return values.every((value) => typeof value === "string") ? values : undefined;
};

const getCalleeName = (node: ts.NewExpression | ts.CallExpression) =>
  ts.isPropertyAccessExpression(node.expression)
    ? node.expression.name.text
    : ts.isIdentifier(node.expression)
      ? node.expression.text
      : "";

const getTemporal = (node: ts.Expression): { value: unknown } | undefined => {
  const temporal: unknown = Reflect.get(HOST_BUILTINS, "Temporal");
  if (typeof temporal !== "object" || temporal === null) return undefined;
  const evaluate = (inner: ts.Expression): { value: unknown } | undefined => {
    const literal = getLiteralValue(inner);
    if (literal !== undefined) return literal;
    if (ts.isParenthesizedExpression(inner)) return evaluate(inner.expression);
    if (ts.isIdentifier(inner)) return inner.text === "Temporal" ? { value: temporal } : undefined;
    if (ts.isObjectLiteralExpression(inner)) {
      const entries = inner.properties.flatMap((property) => {
        if (
          !ts.isPropertyAssignment(property) ||
          !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
        ) {
          return [];
        }
        const evaluated = evaluate(property.initializer);
        return evaluated === undefined ? [] : [[property.name.text, evaluated.value]];
      });
      return entries.length === inner.properties.length
        ? { value: Object.fromEntries(entries) }
        : undefined;
    }
    if (ts.isPropertyAccessExpression(inner)) {
      const target = evaluate(inner.expression);
      return target === undefined || typeof target.value !== "object" || target.value === null
        ? undefined
        : { value: Reflect.get(target.value, inner.name.text) };
    }
    if (ts.isNewExpression(inner) || ts.isCallExpression(inner)) {
      const args = (inner.arguments ?? []).map(evaluate);
      if (args.some((argument) => argument === undefined)) return undefined;
      const values = args.map((argument) => argument?.value);
      if (ts.isNewExpression(inner)) {
        const callee = evaluate(inner.expression);
        return typeof callee?.value === "function"
          ? { value: Reflect.construct(callee.value, values) }
          : undefined;
      }
      if (!ts.isPropertyAccessExpression(inner.expression)) return undefined;
      const target = evaluate(inner.expression.expression);
      if (
        target === undefined ||
        target.value === null ||
        (typeof target.value !== "object" && typeof target.value !== "function")
      ) {
        return undefined;
      }
      const method: unknown = Reflect.get(target.value, inner.expression.name.text);
      return typeof method === "function"
        ? { value: Reflect.apply(method, target.value, values) }
        : undefined;
    }
    return undefined;
  };
  try {
    return evaluate(node);
  } catch (error) {
    if (!isHostRejection(error)) throw error;
    return undefined;
  }
};

const getTemporalKey = (value: unknown) => {
  if (typeof value !== "object" || value === null) return undefined;
  const kind = /^\[object Temporal\.(\w+)\]$/.exec(Object.prototype.toString.call(value))?.[1];
  const get = (key: string) => Reflect.get(value, key);
  const getIso = () => {
    const match = /^([+-]?\d{4,6})-(\d\d)-(\d\d)/.exec(
      String(Reflect.apply(get("toString"), value, [{ calendarName: "always" }])),
    );
    return match === null ? [] : [Number(match[1]), Number(match[2]), Number(match[3])];
  };
  const time = ["hour", "minute", "second", "millisecond", "microsecond", "nanosecond"];
  const calendar = () => getUnitsOf(String(get("calendarId")));
  if (kind === "PlainDate" || kind === "PlainYearMonth" || kind === "PlainMonthDay") {
    return `<<"${kind}", ${getIso().join(", ")}, ${calendar()}>>`;
  }
  if (kind === "PlainDateTime") {
    const iso: object = Reflect.apply(get("withCalendar"), value, ["iso8601"]);
    return `<<"${kind}", ${["year", "month", "day", ...time].map((key) => String(Reflect.get(iso, key))).join(", ")}, ${calendar()}>>`;
  }
  if (kind === "PlainTime")
    return `<<"${kind}", ${time.map((key) => String(get(key))).join(", ")}>>`;
  if (kind === "ZonedDateTime") {
    return `<<"${kind}", ${getUnitsOf(String(get("epochNanoseconds")))}, ${getUnitsOf(String(get("timeZoneId")))}, ${calendar()}>>`;
  }
  if (kind === "Instant") return `<<"${kind}", ${getUnitsOf(String(get("epochNanoseconds")))}>>`;
  return undefined;
};

const DURATION_FIELDS = [
  "years",
  "months",
  "weeks",
  "days",
  "hours",
  "minutes",
  "seconds",
  "milliseconds",
  "microseconds",
  "nanoseconds",
];
const DURATION_FIELDS_SET = new Set<string>(DURATION_FIELDS);
const DURATION_START = /^[+-]?[Pp](?:\d|[Tt])/;

const hasDurationField = (obj: object): boolean => {
  for (const key in obj) {
    if (DURATION_FIELDS_SET.has(key)) return true;
  }
  return false;
};

const getDurationKey = (value: unknown) => {
  const temporal: unknown = Reflect.get(HOST_BUILTINS, "Temporal");
  if (typeof temporal !== "object" || temporal === null) return undefined;
  if (typeof value !== "string" && (typeof value !== "object" || value === null)) return undefined;
  if (typeof value === "string") {
    if (!DURATION_START.test(value)) return undefined;
  } else if (!hasDurationField(value)) {
    return undefined;
  }
  const duration = attempt((): object =>
    Reflect.apply(Reflect.get(Reflect.get(temporal, "Duration"), "from"), undefined, [value]),
  );
  return duration === undefined
    ? undefined
    : `<<"duration", <<${DURATION_FIELDS.map((field) => getUnitsOf(BigInt(Reflect.get(duration, field)).toString())).join(", ")}>>>>`;
};

const IS_TAG_RE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;

interface FileLiterals {
  readonly strings: readonly string[];
  readonly tagStrings: readonly string[];
  readonly arguments: readonly string[];
  readonly numbers: readonly (readonly [string, number])[];
  readonly bigints: readonly string[];
  readonly times: readonly number[];
  readonly temporals: readonly (readonly [string, object])[];
  readonly durations: readonly (readonly [string, unknown])[];
  readonly lists: readonly string[][];
  readonly tagLists: readonly string[][];
  readonly objects: readonly ExtractedObject[];
  readonly locales: readonly (readonly [string, readonly (string | string[] | undefined)[]])[];
  readonly openLocales: readonly string[];
  readonly subclasses: readonly (readonly [string, string])[];
  readonly prefixes: readonly string[];
  readonly hasBigIntWord: boolean;
  readonly hasSupportedValuesOf: boolean;
}

export interface IntlSourceInput {
  readonly cacheKey?: string;
  readonly precomputedLiteralsJson?: string;
  readonly getSourceFile: () => ts.SourceFile;
}

const MAX_FILE_LITERALS_CACHE = 256;
const fileLiteralsCache = new Map<string, FileLiterals>();

let allServiceOptionNames: ReadonlySet<string> | undefined;
const getAllServiceOptionNames = () => {
  if (allServiceOptionNames === undefined) {
    const names = new Set<string>();
    for (const service of SERVICES) {
      for (const option of Object.keys(service.options)) names.add(option);
    }
    allServiceOptionNames = names;
  }
  return allServiceOptionNames;
};

const extractObjectLiteral = (object: ts.ObjectLiteralExpression): ExtractedObject | undefined => {
  const optionNames = getAllServiceOptionNames();
  let relevant = false;
  for (let i = 0; i < object.properties.length; i++) {
    const name = object.properties[i].name;
    if (name === undefined) continue;
    if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
      if (optionNames.has(name.text)) {
        relevant = true;
        break;
      }
    } else if (ts.isComputedPropertyName(name)) {
      relevant = true;
      break;
    }
  }
  if (!relevant) return undefined;
  const props: ExtractedObjectProp[] = [];
  let sig = "";
  for (let i = 0; i < object.properties.length; i++) {
    const property = object.properties[i];
    const name = property.name;
    let propName: string | null | undefined;
    if (name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name))) {
      propName = name.text;
    } else if (
      name !== undefined &&
      ts.isComputedPropertyName(name) &&
      getLiteralValue(name.expression) === undefined
    ) {
      propName = null;
    } else {
      continue;
    }
    const literal = ts.isPropertyAssignment(property)
      ? getLiteralValue(property.initializer)
      : undefined;
    const hasLiteral = literal !== undefined;
    const literalValue = hasLiteral ? literal.value : undefined;
    props.push({ name: propName, hasLiteral, literalValue });
    sig += `${propName ?? "*"}=${hasLiteral ? `${typeof literalValue}:${String(literalValue)}` : "?"};`;
  }
  return { sig, props };
};

const extractFileLiterals = (sourceFile: ts.SourceFile): FileLiterals => {
  const fileText = sourceFile.text;
  const fileHasTemporal = fileText.indexOf("Temporal") !== -1;
  const strings = new Set<string>();
  const args = new Set<string>();
  const numbers = new Map<string, number>();
  const bigints = new Set<string>();
  const times = new Set<number>();
  const temporals = new Map<string, object>();
  const durations = new Map<string, unknown>();
  const lists: string[][] = [];
  const objects: ExtractedObject[] = [];
  const locales = new Map<string, (string | string[] | undefined)[]>();
  const openLocales = new Set<string>();
  const subclasses = new Map<string, string>();
  const prefixes: string[] = [];
  const visit = (node: ts.Node) => {
    const kind = node.kind;
    if (
      (kind === ts.SyntaxKind.ClassDeclaration || kind === ts.SyntaxKind.ClassExpression) &&
      (node as ts.ClassLikeDeclaration).name !== undefined
    ) {
      const cls = node as ts.ClassLikeDeclaration;
      const base = cls.heritageClauses?.[0]?.types[0]?.expression;
      if (base !== undefined && ts.isPropertyAccessExpression(base)) {
        subclasses.set(cls.name!.text, base.name.text);
      }
    }
    if (
      kind === ts.SyntaxKind.StringLiteral ||
      kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral
    ) {
      const text = (node as ts.StringLiteralLike).text;
      strings.add(text);
      if (text.length >= 2) {
        const c0 = text.charCodeAt(0);
        if (c0 === 80 || c0 === 112 || c0 === 43 || c0 === 45) {
          const duration = getDurationKey(text);
          if (duration !== undefined) durations.set(duration, text);
        }
      }
      const parent = node.parent;
      const pKind = parent.kind;
      if (
        pKind === ts.SyntaxKind.ArrayLiteralExpression ||
        (pKind === ts.SyntaxKind.PropertyAccessExpression &&
          (parent as ts.PropertyAccessExpression).expression === node) ||
        ((pKind === ts.SyntaxKind.CallExpression || pKind === ts.SyntaxKind.NewExpression) &&
          (parent as ts.CallExpression | ts.NewExpression).arguments?.includes(
            node as ts.Expression,
          ))
      ) {
        args.add(text);
      }
      if (text.length <= 8) {
        lists.push([...text]);
      }
    } else if (kind === ts.SyntaxKind.NumericLiteral) {
      const folded = getNumber((node as ts.NumericLiteral).text);
      numbers.set(getNumberKey(folded), folded);
      numbers.set(getNumberKey(-folded), -folded);
    } else if (kind === ts.SyntaxKind.BinaryExpression) {
      const bin = node as ts.BinaryExpression;
      const opKind = bin.operatorToken.kind;
      if (Object.hasOwn(OPERATORS, opKind)) {
        const folded = getLiteralValue(bin)?.value;
        if (typeof folded === "string") strings.add(folded);
        else if (typeof folded === "number") {
          numbers.set(getNumberKey(folded), folded);
          numbers.set(getNumberKey(-folded), -folded);
        }
      }
      if (
        opKind === ts.SyntaxKind.PlusToken &&
        (bin.left.kind === ts.SyntaxKind.StringLiteral ||
          bin.left.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral) &&
        getLiteralValue(bin.right) === undefined
      ) {
        const prefix = (bin.left as ts.StringLiteralLike).text;
        if (
          prefix.length >= 2 &&
          prefix.charCodeAt(prefix.length - 1) === 45 &&
          /^[A-Za-z0-9]{1,8}(?:-[A-Za-z0-9]{1,8})*-$/.test(prefix)
        ) {
          prefixes.push(prefix);
        }
      }
    } else if (kind === ts.SyntaxKind.PropertyAccessExpression) {
      const pa = node as ts.PropertyAccessExpression;
      if (
        pa.expression.kind === ts.SyntaxKind.Identifier &&
        (pa.expression as ts.Identifier).text === "Number" &&
        NUMBER_CONSTANTS.has(pa.name.text)
      ) {
        const folded = Reflect.get(Number, pa.name.text);
        if (typeof folded === "number") {
          numbers.set(getNumberKey(folded), folded);
          numbers.set(getNumberKey(-folded), -folded);
        }
      }
    } else if (kind === ts.SyntaxKind.BigIntLiteral) {
      const digits = BigInt((node as ts.BigIntLiteral).text.slice(0, -1).replaceAll("_", ""));
      bigints.add(digits.toString());
      bigints.add((-digits).toString());
    } else if (kind === ts.SyntaxKind.ObjectLiteralExpression) {
      const objNode = node as ts.ObjectLiteralExpression;
      const extractedObj = extractObjectLiteral(objNode);
      if (extractedObj !== undefined) {
        objects.push(extractedObj);
        let maybeDuration = false;
        const props = extractedObj.props;
        for (let i = 0; i < props.length; i++) {
          const pn = props[i].name;
          if (pn !== null && DURATION_FIELDS_SET.has(pn)) {
            maybeDuration = true;
            break;
          }
        }
        if (maybeDuration) {
          const object = getTemporal(objNode);
          const duration = object === undefined ? undefined : getDurationKey(object.value);
          if (duration !== undefined) durations.set(duration, object?.value);
        }
      }
    } else if (kind === ts.SyntaxKind.ArrayLiteralExpression) {
      const list = getStringList(node as ts.ArrayLiteralExpression);
      if (list !== undefined) lists.push(list);
    } else if (kind === ts.SyntaxKind.NewExpression || kind === ts.SyntaxKind.CallExpression) {
      const callNode = node as ts.CallExpression | ts.NewExpression;
      const name = getCalleeName(callNode);
      const isDate = kind === ts.SyntaxKind.NewExpression ? name === "Date" : name === "UTC";
      const callArgs = callNode.arguments;
      if (isDate && callArgs !== undefined && callArgs.length > 0) {
        const values = callArgs.map((argument) => getLiteralValue(argument));
        if (values.every((value) => value !== undefined && value.value !== undefined)) {
          const dateArgs = values.map((value) => value?.value);
          const time = attempt((): number =>
            kind === ts.SyntaxKind.NewExpression
              ? Reflect.construct(HOST_BUILTINS.Date, dateArgs).getTime()
              : Reflect.apply(HOST_BUILTINS.Date.UTC, undefined, dateArgs),
          );
          if (time !== undefined) times.add(time);
        }
      }
      const localeArg = callArgs?.[name === "localeCompare" ? 1 : 0];
      let named = locales.get(name);
      if (named === undefined) {
        named = [];
        locales.set(name, named);
      }
      if (fileHasTemporal) {
        const temporal = getTemporal(callNode);
        const duration = temporal === undefined ? undefined : getDurationKey(temporal.value);
        if (duration !== undefined) durations.set(duration, temporal?.value);
        const key = temporal === undefined ? undefined : getTemporalKey(temporal.value);
        if (key !== undefined && typeof temporal?.value === "object" && temporal.value !== null)
          temporals.set(key, temporal.value);
      }
      const literal = localeArg === undefined ? { value: undefined } : getLiteralValue(localeArg);
      const list = localeArg === undefined ? undefined : getStringList(localeArg);
      if (
        literal !== undefined &&
        (literal.value === undefined || typeof literal.value === "string")
      ) {
        named.push(literal.value);
      } else if (list !== undefined) named.push(list);
      else openLocales.add(name);
    } else if (kind === ts.SyntaxKind.TemplateExpression) {
      const tpl = node as ts.TemplateExpression;
      if (tpl.templateSpans.length === 1 && tpl.templateSpans[0].literal.text === "") {
        const prefix = tpl.head.text;
        if (
          prefix.length >= 2 &&
          prefix.charCodeAt(prefix.length - 1) === 45 &&
          /^[A-Za-z0-9]{1,8}(?:-[A-Za-z0-9]{1,8})*-$/.test(prefix)
        ) {
          prefixes.push(prefix);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  const stringsArr = [...strings];
  const tagStringsArr: string[] = [];
  for (let i = 0; i < stringsArr.length; i++) {
    if (IS_TAG_RE.test(stringsArr[i])) tagStringsArr.push(stringsArr[i]);
  }
  const tagListsArr: string[][] = [];
  for (let i = 0; i < lists.length; i++) {
    const list = lists[i];
    if (list.length > 1) {
      let ok = true;
      for (let j = 0; j < list.length; j++) {
        if (!IS_TAG_RE.test(list[j])) {
          ok = false;
          break;
        }
      }
      if (ok) tagListsArr.push(list);
    }
  }
  return {
    strings: stringsArr,
    tagStrings: tagStringsArr,
    arguments: [...args],
    numbers: [...numbers],
    bigints: [...bigints],
    times: [...times],
    temporals: [...temporals],
    durations: [...durations],
    lists,
    tagLists: tagListsArr,
    objects,
    locales: [...locales],
    openLocales: [...openLocales],
    subclasses: [...subclasses],
    prefixes,
    hasBigIntWord: /\bBig(?:Int\(|Int64Array|Uint64Array)/.test(sourceFile.text),
    hasSupportedValuesOf: /\bsupportedValuesOf\b/.test(sourceFile.text),
  };
};

const isJsonSafeLiteral = (v: unknown): boolean => {
  if (v === undefined || v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v) && !Object.is(v, -0);
  return false;
};

interface SerializedFileLiterals {
  readonly strings: readonly string[];
  readonly tagStrings: readonly string[];
  readonly arguments: readonly string[];
  readonly numberKeys: readonly string[];
  readonly bigints: readonly string[];
  readonly times: readonly number[];
  readonly lists: readonly string[][];
  readonly tagLists: readonly string[][];
  readonly objects: readonly ExtractedObject[];
  readonly locales: readonly (readonly [string, readonly (string | string[] | null)[]])[];
  readonly openLocales: readonly string[];
  readonly subclasses: readonly (readonly [string, string])[];
  readonly prefixes: readonly string[];
  readonly hasBigIntWord: boolean;
  readonly hasSupportedValuesOf: boolean;
}

export const serializeFileLiterals = (
  sourceFile: ts.SourceFile,
  cacheKey?: string,
): string | undefined => {
  let lit = cacheKey !== undefined ? fileLiteralsCache.get(cacheKey) : undefined;
  if (lit === undefined) {
    lit = extractFileLiterals(sourceFile);
    if (cacheKey !== undefined) {
      if (fileLiteralsCache.size >= MAX_FILE_LITERALS_CACHE) {
        const oldest = fileLiteralsCache.keys().next().value;
        if (oldest !== undefined) fileLiteralsCache.delete(oldest);
      }
      fileLiteralsCache.set(cacheKey, lit);
    }
  }
  if (lit.temporals.length > 0 || lit.durations.length > 0) return undefined;
  for (let i = 0; i < lit.objects.length; i++) {
    const props = lit.objects[i].props;
    for (let j = 0; j < props.length; j++) {
      if (props[j].hasLiteral && !isJsonSafeLiteral(props[j].literalValue)) return undefined;
    }
  }
  for (let i = 0; i < lit.times.length; i++) {
    if (!Number.isFinite(lit.times[i])) return undefined;
  }
  const payload: SerializedFileLiterals = {
    strings: lit.strings,
    tagStrings: lit.tagStrings,
    arguments: lit.arguments,
    numberKeys: lit.numbers.map((e) => e[0]),
    bigints: lit.bigints,
    times: lit.times,
    lists: lit.lists,
    tagLists: lit.tagLists,
    objects: lit.objects,
    locales: lit.locales.map(([name, entries]) => [
      name,
      entries.map((entry) => (entry === undefined ? null : entry)),
    ]),
    openLocales: lit.openLocales,
    subclasses: lit.subclasses,
    prefixes: lit.prefixes,
    hasBigIntWord: lit.hasBigIntWord,
    hasSupportedValuesOf: lit.hasSupportedValuesOf,
  };
  return JSON.stringify(payload);
};

const deserializeFileLiterals = (json: string): FileLiterals | undefined => {
  try {
    const raw = JSON.parse(json) as SerializedFileLiterals;
    const numbers: [string, number][] = new Array(raw.numberKeys.length);
    for (let i = 0; i < raw.numberKeys.length; i++) {
      const k = raw.numberKeys[i];
      numbers[i] = [k, k === "-0" ? -0 : Number(k)];
    }
    const locales: [string, (string | string[] | undefined)[]][] = new Array(raw.locales.length);
    for (let i = 0; i < raw.locales.length; i++) {
      const [name, entries] = raw.locales[i];
      locales[i] = [name, entries.map((entry) => (entry === null ? undefined : entry))];
    }
    return {
      strings: raw.strings,
      tagStrings: raw.tagStrings,
      arguments: raw.arguments,
      numbers,
      bigints: raw.bigints,
      times: raw.times,
      temporals: [],
      durations: [],
      lists: raw.lists,
      tagLists: raw.tagLists,
      objects: raw.objects,
      locales,
      openLocales: raw.openLocales,
      subclasses: raw.subclasses,
      prefixes: raw.prefixes,
      hasBigIntWord: raw.hasBigIntWord,
      hasSupportedValuesOf: raw.hasSupportedValuesOf,
    };
  } catch {
    // HACK: a cache file that can't be read or decoded counts as missing, whatever the error
    return undefined;
  }
};

const getCachedFileLiterals = (input: IntlSourceInput): FileLiterals => {
  const key = input.cacheKey;
  if (key !== undefined) {
    const cached = fileLiteralsCache.get(key);
    if (cached !== undefined) {
      fileLiteralsCache.delete(key);
      fileLiteralsCache.set(key, cached);
      return cached;
    }
  }
  const extracted =
    (input.precomputedLiteralsJson !== undefined
      ? deserializeFileLiterals(input.precomputedLiteralsJson)
      : undefined) ?? extractFileLiterals(input.getSourceFile());
  if (key !== undefined) {
    if (fileLiteralsCache.size >= MAX_FILE_LITERALS_CACHE) {
      const oldest = fileLiteralsCache.keys().next().value;
      if (oldest !== undefined) fileLiteralsCache.delete(oldest);
    }
    fileLiteralsCache.set(key, extracted);
  }
  return extracted;
};

const getLiteralsFromInputs = (inputs: readonly IntlSourceInput[]) => {
  const literals: Literals = {
    strings: new Set(),
    tagStrings: new Set(),
    arguments: new Set(),
    numbers: new Map(
      [0, -0, 1, -1, Number.NaN, Infinity, -Infinity].map((value) => [getNumberKey(value), value]),
    ),
    bigints: new Set(),
    times: new Set(),
    temporals: new Map(),
    durations: new Map(),
    lists: [[]],
    tagLists: [],
    objects: [],
    locales: new Map(),
    openLocales: new Set(),
    tags: new Set(),
    values: new Set(),
  };
  const subclasses = new Map<string, string>();
  const prefixes: string[] = [];
  let hasBigIntWord = false;
  let hasSupportedValuesOf = false;
  const visitInput = (input: IntlSourceInput) => {
    const part = getCachedFileLiterals(input);
    for (let j = 0; j < part.strings.length; j++) literals.strings.add(part.strings[j]);
    for (let j = 0; j < part.tagStrings.length; j++) literals.tagStrings.add(part.tagStrings[j]);
    for (let j = 0; j < part.arguments.length; j++) literals.arguments.add(part.arguments[j]);
    for (let j = 0; j < part.numbers.length; j++) {
      literals.numbers.set(part.numbers[j][0], part.numbers[j][1]);
    }
    for (let j = 0; j < part.bigints.length; j++) literals.bigints.add(part.bigints[j]);
    for (let j = 0; j < part.times.length; j++) literals.times.add(part.times[j]);
    for (let j = 0; j < part.temporals.length; j++) {
      literals.temporals.set(part.temporals[j][0], part.temporals[j][1]);
    }
    for (let j = 0; j < part.durations.length; j++) {
      literals.durations.set(part.durations[j][0], part.durations[j][1]);
    }
    for (let j = 0; j < part.lists.length; j++) literals.lists.push(part.lists[j]);
    for (let j = 0; j < part.tagLists.length; j++) literals.tagLists.push(part.tagLists[j]);
    for (let j = 0; j < part.objects.length; j++) literals.objects.push(part.objects[j]);
    for (let j = 0; j < part.locales.length; j++) {
      const [name, entries] = part.locales[j];
      let target = literals.locales.get(name);
      if (target === undefined) {
        target = [undefined];
        literals.locales.set(name, target);
      }
      for (let k = 0; k < entries.length; k++) target.push(entries[k]);
    }
    for (let j = 0; j < part.openLocales.length; j++) literals.openLocales.add(part.openLocales[j]);
    for (let j = 0; j < part.subclasses.length; j++) {
      subclasses.set(part.subclasses[j][0], part.subclasses[j][1]);
    }
    for (let j = 0; j < part.prefixes.length; j++) prefixes.push(part.prefixes[j]);
    if (part.hasBigIntWord) hasBigIntWord = true;
    if (part.hasSupportedValuesOf) hasSupportedValuesOf = true;
  };
  // Visit imported/library files before the entry file (inputs[0]) so stable library literals
  // keep a consistent insertion order across different entry drivers.
  for (let i = 1; i < inputs.length; i++) visitInput(inputs[i]);
  if (inputs.length > 0) visitInput(inputs[0]);
  if (prefixes.length > 0) {
    const subtags = [...literals.strings].filter((text) =>
      /^[A-Za-z0-9]{1,8}(?:-[A-Za-z0-9]{1,8})*$/.test(text),
    );
    for (const prefix of prefixes) {
      for (const subtag of subtags) literals.tags.add(prefix + subtag);
    }
  }
  if (hasBigIntWord) {
    for (const value of literals.numbers.values()) {
      if (Number.isSafeInteger(value)) literals.bigints.add(BigInt(value).toString());
    }
  }
  if (hasSupportedValuesOf) {
    for (const key of [
      "calendar",
      "collation",
      "currency",
      "numberingSystem",
      "timeZone",
      "unit",
    ]) {
      if (!literals.strings.has(key)) continue;
      const supported: string[] = Reflect.apply(
        Reflect.get(HOST_BUILTINS.Intl, "supportedValuesOf"),
        undefined,
        [key],
      );
      for (const value of supported) {
        literals.values.add(value);
      }
    }
  }
  for (const [name, service] of subclasses) {
    literals.locales.set(service, [
      ...(literals.locales.get(service) ?? [undefined]),
      ...(literals.locales.get(name) ?? []),
    ]);
    if (literals.openLocales.has(name)) literals.openLocales.add(service);
  }
  return literals;
};

const getLiterals = (sourceFiles: readonly ts.SourceFile[]) =>
  getLiteralsFromInputs(sourceFiles.map((sourceFile) => ({ getSourceFile: () => sourceFile })));

const getBags = (service: Pick<Service, "name" | "options" | "callers">, literals: Literals) => {
  let candidates: unknown[] | undefined;
  const optionCandidates = new Map<string, unknown[]>();
  const getOptionCandidates = (name: string): unknown[] => {
    let list = optionCandidates.get(name);
    if (list !== undefined) return list;
    const validate = service.options[name];
    if (validate === undefined) {
      list = [];
    } else if (validate === isBoolean) {
      list = [true, false];
    } else if (validate === isInteger) {
      list = [];
      for (const n of literals.numbers.values()) {
        if (Number.isInteger(n)) list.push(n);
      }
    } else {
      const allowed = oneOfValuesMap.get(validate);
      if (allowed !== undefined) {
        list = [];
        for (let i = 0; i < allowed.length; i++) {
          const v = allowed[i];
          if (literals.strings.has(v)) list.push(v);
        }
        for (let i = 0; i < allowed.length; i++) {
          const v = allowed[i];
          if (literals.values.has(v)) list.push(v);
        }
        for (const n of literals.numbers.values()) {
          if (validate(n)) list.push(n);
        }
        if (validate(true)) list.push(true);
        if (validate(false)) list.push(false);
      } else {
        if (candidates === undefined) {
          candidates = [
            ...literals.strings,
            ...literals.values,
            ...literals.numbers.values(),
            true,
            false,
          ];
        }
        list = candidates.filter(validate);
      }
    }
    optionCandidates.set(name, list);
    return list;
  };
  let computedOptionNames: string[] | undefined;
  const getObjectBags = (object: ExtractedObject) =>
    object.props.reduce<Record<string, unknown>[] | undefined>(
      (made, property) => {
        const names =
          property.name !== null
            ? Object.hasOwn(service.options, property.name)
              ? [property.name]
              : []
            : (computedOptionNames ??= Object.keys(service.options).filter((option) =>
                literals.strings.has(option),
              ));
        if (made === undefined || names.length === 0) return made;
        const next = made.flatMap((bag) =>
          names.flatMap((name) =>
            (property.hasLiteral ? [property.literalValue] : getOptionCandidates(name)).map(
              (value) => ({ ...bag, [name]: value }),
            ),
          ),
        );
        return next.length > MOST_BAGS_PER_LITERAL ? undefined : next;
      },
      [{}],
    ) ?? [];
  const bagMap = new Map<string, Record<string, unknown>>();
  bagMap.set("", {});
  const seenObjSigs = new Set<string>();
  const objects = literals.objects;
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (seenObjSigs.has(obj.sig)) continue;
    seenObjSigs.add(obj.sig);
    const objBags = getObjectBags(obj);
    for (let j = 0; j < objBags.length; j++) {
      const b = objBags[j];
      const bk = getBagCacheKey(b);
      if (!bagMap.has(bk)) bagMap.set(bk, b);
    }
  }
  return [...bagMap.values()];
};

const getLocaleCandidates = (service: Pick<Service, "name" | "callers">, literals: Literals) => {
  const names = [service.name, ...service.callers];
  const named = names.flatMap((name) => literals.locales.get(name) ?? []);
  const isOpen = names.some((name) => literals.openLocales.has(name));
  if (!isOpen) return [undefined, ...named];
  const open: (string | string[])[] = [];
  for (const s of literals.tagStrings) open.push(s);
  if (literals.tags.size > 0) {
    for (const t of literals.tags) {
      if (IS_TAG_RE.test(t)) open.push(t);
    }
  }
  for (let i = 0; i < literals.tagLists.length; i++) open.push(literals.tagLists[i]);
  return [undefined, ...named, ...open];
};

const canonicalLocaleCache = new Map<string, string[] | undefined>();
const canonicalLocaleListCache = new Map<string, string[] | undefined>();
const MAX_CANONICAL_LOCALE_CACHE = 8192;

const getCanonical = (locales: string | string[] | undefined) => {
  if (locales === undefined) return [];
  if (typeof locales === "string") {
    if (canonicalLocaleCache.has(locales)) return canonicalLocaleCache.get(locales);
    let result: string[] | undefined;
    try {
      result = getCanonicalLocales(locales);
    } catch (error) {
      if (!isHostRejection(error)) throw error;
      result = undefined;
    }
    if (canonicalLocaleCache.size < MAX_CANONICAL_LOCALE_CACHE) {
      canonicalLocaleCache.set(locales, result);
    }
    return result;
  }
  // oxlint-disable-next-line tla-ts/no-joined-keys -- a list of any length needs one text, and no locale holds the separator
  const listKey = locales.join("\0");
  if (canonicalLocaleListCache.has(listKey)) return canonicalLocaleListCache.get(listKey);
  let result: string[] | undefined;
  try {
    result = getCanonicalLocales(locales);
  } catch (error) {
    if (!isHostRejection(error)) throw error;
    result = undefined;
  }
  if (canonicalLocaleListCache.size < MAX_CANONICAL_LOCALE_CACHE) {
    canonicalLocaleListCache.set(listKey, result);
  }
  return result;
};

const getTlaValue = (value: unknown): string =>
  value === undefined
    ? "Empty"
    : typeof value === "string"
      ? getUnitsOf(value)
      : typeof value === "boolean"
        ? value
          ? "TRUE"
          : "FALSE"
        : String(value);

const getJsTlaValue = (value: unknown): string | undefined =>
  value === undefined
    ? "Undefined"
    : typeof value === "string"
      ? `Str(${getUnitsOf(value)})`
      : typeof value === "boolean"
        ? value
          ? "True"
          : "False"
        : typeof value === "number" && Number.isInteger(value) && Math.abs(value) < 2 ** 31
          ? `IntV(${value})`
          : Array.isArray(value)
            ? getElements(value)
            : undefined;

const getElements = (values: readonly unknown[]) => {
  const elements = values.map(getJsTlaValue);
  return elements.some((element) => element === undefined)
    ? undefined
    : `[elements |-> <<${elements.join(", ")}>>]`;
};

const getArray = (values: readonly unknown[]) => {
  const elements = getElements(values);
  return elements === undefined ? undefined : `[found |-> "array", ${elements.slice(1)}`;
};

const getNumberArgument = (value: number) =>
  `<<"number", ${getUnitsOf(String(value))}, ${Object.is(value, -0) ? "TRUE" : "FALSE"}>>`;

const getParts = (parts: readonly object[]) =>
  `[found |-> "parts", parts |-> <<${parts
    .map(
      (part) =>
        `<<${Object.entries(part)
          .map((entry) => `<<${getUnitsOf(entry[0])}, ${getUnitsOf(String(entry[1]))}>>`)
          .join(", ")}>>`,
    )
    .join(", ")}>>]`;

const getValue = (value: unknown) => {
  const jsTla = getJsTlaValue(value);
  return jsTla === undefined ? undefined : `[found |-> "value", value |-> ${jsTla}]`;
};

const getAnswer = (answer: () => string | undefined) => {
  try {
    return answer();
  } catch (error) {
    return `[found |-> "error", error |-> "${getErrorName(error)}"]`;
  }
};

const getNumbers = (literals: Literals) => [...literals.numbers.values()];

const getEntryCount = (count: number, isEach: boolean, isPairs: boolean) =>
  (isEach ? count : 0) + (isPairs ? count ** 2 : 0);

const getTimeClip = (time: number) =>
  !Number.isFinite(time) || Math.abs(time) > 8.64e15 ? Number.NaN : Math.trunc(time) + 0;

const NUMBER_FORMAT_SLOTS = [
  "style",
  "currency",
  "currencyDisplay",
  "currencySign",
  "unit",
  "unitDisplay",
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "useGrouping",
  "notation",
  "compactDisplay",
  "signDisplay",
  "roundingIncrement",
  "roundingMode",
  "roundingPriority",
  "trailingZeroDisplay",
];
const PLURAL_RULES_SLOTS = [
  "type",
  "notation",
  "compactDisplay",
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "roundingIncrement",
  "roundingMode",
  "roundingPriority",
  "trailingZeroDisplay",
];

const getSlots = (slots: string[], resolved: Record<string, unknown>) =>
  `<<${slots.map((key) => getTlaValue(resolved[key] === false ? "false" : resolved[key])).join(", ")}>>`;

const getRead = (service: Service, bag: Record<string, unknown>) => {
  const values = Object.entries(service.options).map((entry) => {
    const encode = service.encoders?.[entry[0]];
    return bag[entry[0]] === undefined
      ? "Empty"
      : encode !== undefined
        ? encode(bag[entry[0]])
        : entry[1] === isBoolean
          ? getTlaValue(Boolean(bag[entry[0]]))
          : getTlaValue(String(bag[entry[0]]));
  });
  return values.some((value) => value === undefined) ? undefined : `<<${values.join(", ")}>>`;
};

const getSegments = (segmenter: Intl.Segmenter, text: string) => {
  const segments = [...segmenter.segment(text)];
  const isWord = segmenter.resolvedOptions().granularity === "word";
  return `[found |-> "segments", starts |-> <<${segments.map((segment) => segment.index).join(", ")}>>, words |-> <<${isWord ? segments.map((segment) => (segment.isWordLike === true ? "TRUE" : "FALSE")).join(", ") : ""}>>]`;
};

const SERVICES: Service[] = [
  {
    name: "NumberFormat",
    options: {
      ...MATCHER,
      numberingSystem: isTypeSequence,
      style: isOneOf("decimal", "percent", "currency", "unit"),
      currency: (value) => typeof value === "string" && /^[A-Za-z]{3}$/.test(value),
      currencyDisplay: isOneOf("code", "symbol", "narrowSymbol", "name"),
      currencySign: isOneOf("standard", "accounting"),
      unit: (value) => typeof value === "string" && /^[a-z]+(?:-[a-z]+)*$/.test(value),
      unitDisplay: isOneOf("short", "narrow", "long"),
      notation: isOneOf("standard", "scientific", "engineering", "compact"),
      ...DIGITS,
      compactDisplay: isOneOf("short", "long"),
      useGrouping: (value) =>
        typeof value === "boolean" || isOneOf("min2", "auto", "always", "true", "false")(value),
      signDisplay: isOneOf("auto", "never", "always", "exceptZero", "negative"),
    },
    getConfig: (bag, resolved) =>
      `${getTlaValue(String(bag.localeMatcher ?? "best fit"))}, ${getTlaValue(bag.numberingSystem === undefined ? undefined : String(bag.numberingSystem))}, ${getSlots(
        NUMBER_FORMAT_SLOTS,
        {
          ...resolved,
          // Node's resolvedOptions gives "standard" where signDisplay is "never", but the slot keeps it.
          currencySign:
            resolved.style === "currency" ? String(bag.currencySign ?? "standard") : undefined,
        },
      )}`,
    getMethods: (format: RangeFormat, literals, words, most) => {
      const strings = [...literals.strings].filter(
        (text) => text.length <= 40 && /\d|Infinity/.test(text),
      );
      const isFormat = ["format", "formatToParts", "toLocaleString"].some((word) =>
        words.has(word),
      );
      const isRange = words.has("formatRange") || words.has("formatRangeToParts");
      const count = literals.numbers.size + literals.bigints.size + strings.length;
      if (getEntryCount(count, isFormat, isRange) > most) return undefined;
      const values = [
        ...getNumbers(literals).map((value) => ({ value, key: getNumberArgument(value) })),
        ...[...literals.bigints].map((value) => ({
          value: BigInt(value),
          key: `<<"bigint", ${getUnitsOf(value)}>>`,
        })),
        ...strings.map((value) => ({ value, key: `<<"string", ${getUnitsOf(value)}>>` })),
      ];
      const methods = new Map<string, string | undefined>();
      if (isFormat) {
        for (const value of values) {
          methods.set(
            `"formatToParts", <<${value.key}>>`,
            getCachedFormatToParts(format, value.key, value.value),
          );
        }
      }
      if (isRange) {
        for (const start of values) {
          for (const end of values) {
            methods.set(
              `"formatRangeToParts", <<${start.key}, ${end.key}>>`,
              getAnswer(() => getParts(format.formatRangeToParts(start.value, end.value))),
            );
          }
        }
      }
      return methods;
    },
    callers: ["toLocaleString"],
  },
  {
    name: "PluralRules",
    options: {
      ...MATCHER,
      type: isOneOf("cardinal", "ordinal"),
      notation: isOneOf("standard", "scientific", "engineering", "compact"),
      compactDisplay: isOneOf("short", "long"),
      ...DIGITS,
    },
    getConfig: (bag, resolved) =>
      `${getTlaValue(String(bag.localeMatcher ?? "best fit"))}, ${getSlots(PLURAL_RULES_SLOTS, resolved)}`,
    getMethods: (rules: Intl.PluralRules, literals, words, most) => {
      const numbers = getNumbers(literals);
      if (getEntryCount(numbers.length, words.has("select"), words.has("selectRange")) > most) {
        return undefined;
      }
      const methods = new Map<string, string | undefined>();
      if (words.has("select")) {
        for (const value of numbers) {
          methods.set(`"select", <<${getNumberArgument(value)}>>`, getValue(rules.select(value)));
        }
      }
      if (words.has("selectRange")) {
        for (const start of numbers) {
          for (const end of numbers) {
            methods.set(
              `"selectRange", <<${getNumberArgument(start)}, ${getNumberArgument(end)}>>`,
              getAnswer(() =>
                getValue(Reflect.apply(Reflect.get(rules, "selectRange"), rules, [start, end])),
              ),
            );
          }
        }
      }
      return methods;
    },
    callers: [],
  },
  {
    name: "ListFormat",
    options: {
      ...MATCHER,
      type: isOneOf("conjunction", "disjunction", "unit"),
      style: isOneOf("long", "short", "narrow"),
    },
    getConfig: () => "",
    getMethods: (format: Intl.ListFormat, literals, words, most) => {
      const methods = new Map<string, string | undefined>();
      if (words.has("format") || words.has("formatToParts")) {
        const values = literals.lists.map((value) => ({
          value,
          key: `<<${value.map(getUnitsOf).join(", ")}>>`,
        }));
        if (new Set(values.map((value) => value.key)).size > most) return undefined;
        for (const list of values) {
          methods.set(
            `"formatToParts", <<${list.key}>>`,
            getParts(format.formatToParts(list.value)),
          );
        }
      }
      return methods;
    },
    callers: [],
  },
  {
    name: "RelativeTimeFormat",
    options: {
      ...MATCHER,
      numberingSystem: isTypeSequence,
      style: isOneOf("long", "short", "narrow"),
      numeric: isOneOf("always", "auto"),
    },
    getConfig: () => "",
    getMethods: (format: PartsFormat, literals, words, most) => {
      const methods = new Map<string, string | undefined>();
      if (words.has("format") || words.has("formatToParts")) {
        const units = [...literals.strings].filter((text) => /^[a-z]{3,12}$/.test(text));
        const numbers = getNumbers(literals);
        if (numbers.length * units.length > most) return undefined;
        for (const value of numbers) {
          for (const unit of units) {
            methods.set(
              `"formatToParts", <<${getNumberArgument(value)}, ${getUnitsOf(unit)}>>`,
              getAnswer(() => getParts(format.formatToParts(value, unit))),
            );
          }
        }
      }
      return methods;
    },
    callers: [],
  },
  {
    name: "DisplayNames",
    options: {
      ...MATCHER,
      style: isOneOf("narrow", "short", "long"),
      type: isOneOf("language", "region", "script", "currency", "calendar", "dateTimeField"),
      fallback: isOneOf("code", "none"),
      languageDisplay: isOneOf("dialect", "standard"),
    },
    getConfig: () => "",
    getMethods: (names: Intl.DisplayNames, literals, words, most) => {
      const methods = new Map<string, string | undefined>();
      if (words.has("of")) {
        const codes = [...literals.strings].filter((text) => text.length <= 40);
        if (codes.length > most) return undefined;
        for (const code of codes) {
          methods.set(
            `"of", <<${getUnitsOf(code)}>>`,
            getAnswer(() => getValue(names.of(code))),
          );
        }
      }
      return methods;
    },
    callers: [],
  },
  {
    name: "DateTimeFormat",
    options: {
      ...MATCHER,
      calendar: isTypeSequence,
      numberingSystem: isTypeSequence,
      hour12: isBoolean,
      hourCycle: isOneOf("h11", "h12", "h23", "h24"),
      timeZone: (value) =>
        typeof value === "string" &&
        /^(?:[A-Za-z_-]+\/[A-Za-z0-9_+/-]+|utc|gmt|[+-]\d\d(?::?\d\d)?)$/i.test(value),
      weekday: isOneOf("narrow", "short", "long"),
      era: isOneOf("narrow", "short", "long"),
      year: isOneOf("2-digit", "numeric"),
      month: isOneOf("2-digit", "numeric", "narrow", "short", "long"),
      day: isOneOf("2-digit", "numeric"),
      dayPeriod: isOneOf("narrow", "short", "long"),
      hour: isOneOf("2-digit", "numeric"),
      minute: isOneOf("2-digit", "numeric"),
      second: isOneOf("2-digit", "numeric"),
      fractionalSecondDigits: isInteger,
      timeZoneName: isOneOf(
        "short",
        "long",
        "shortOffset",
        "longOffset",
        "shortGeneric",
        "longGeneric",
      ),
      formatMatcher: isOneOf("basic", "best fit"),
      dateStyle: isOneOf("full", "long", "medium", "short"),
      timeStyle: isOneOf("full", "long", "medium", "short"),
    },
    encoders: {
      timeZone: (value) => {
        if (String(value).toUpperCase() === "UTC") return getUnitsOf("UTC");
        const temporal: unknown = Reflect.get(HOST_BUILTINS, "Temporal");
        if (typeof temporal !== "object" || temporal === null) return undefined;
        try {
          const zoned: object = Reflect.construct(Reflect.get(temporal, "ZonedDateTime"), [
            0n,
            String(value),
          ]);
          return getUnitsOf(String(Reflect.get(zoned, "timeZoneId")));
        } catch (error) {
          if (!isHostRejection(error)) throw error;
          return undefined;
        }
      },
      fractionalSecondDigits: (value) => String(Math.floor(Number(value))),
    },
    getConfig: () => "",
    getMethods: (format: RangeFormat, literals, words, most) => {
      const methods = new Map<string, string | undefined>();
      const times = [...new Set([...getNumbers(literals), ...literals.times].map(getTimeClip))];
      const isFormat = words.has("format") || words.has("formatToParts");
      const isRange = words.has("formatRange") || words.has("formatRangeToParts");
      const count = times.length + literals.temporals.size;
      if (getEntryCount(count, isFormat, isRange) > most) return undefined;
      const values = [
        ...times.map((time) => ({ key: getNumberArgument(time), value: time })),
        ...[...literals.temporals].map((entry) => ({ key: entry[0], value: entry[1] })),
      ];
      if (isFormat) {
        for (const value of values) {
          methods.set(
            `"formatToParts", <<${value.key}>>`,
            getCachedAnswerFormatToParts(format, value.key, value.value),
          );
        }
      }
      if (isRange) {
        for (const start of values) {
          for (const end of values) {
            methods.set(
              `"formatRangeToParts", <<${start.key}, ${end.key}>>`,
              getCachedAnswerFormatRangeToParts(format, start.key, end.key, start.value, end.value),
            );
          }
        }
      }
      return methods;
    },
    callers: [],
  },
  {
    name: "DurationFormat",
    options: {
      ...MATCHER,
      numberingSystem: isTypeSequence,
      style: isOneOf("long", "short", "narrow", "digital"),
      ...Object.fromEntries(
        DURATION_FIELDS.flatMap((field) => [
          [field, isOneOf("long", "short", "narrow", "numeric", "2-digit")],
          [`${field}Display`, isOneOf("auto", "always")],
        ]),
      ),
      fractionalDigits: isInteger,
    },
    getConfig: (bag) =>
      `${getTlaValue(String(bag.localeMatcher ?? "best fit"))}, ${getTlaValue(bag.numberingSystem === undefined ? undefined : String(bag.numberingSystem))}, ${getTlaValue(String(bag.style ?? "short"))}, <<${DURATION_FIELDS.flatMap(
        (field) =>
          [field, `${field}Display`].map((key) =>
            getTlaValue(bag[key] === undefined ? undefined : String(bag[key])),
          ),
      ).join(
        ", ",
      )}>>, ${bag.fractionalDigits === undefined ? "Empty" : String(Math.floor(Number(bag.fractionalDigits)))}`,
    getMethods: (format: PartsFormat, literals, words, most) => {
      const methods = new Map<string, string | undefined>();
      if (["format", "formatToParts", "toLocaleString"].some((word) => words.has(word))) {
        if (literals.durations.size > most) return undefined;
        for (const [key, value] of literals.durations) {
          methods.set(
            `"formatToParts", <<${key}>>`,
            getCachedAnswerFormatToParts(format, key, value),
          );
        }
      }
      return methods;
    },
    callers: ["toLocaleString"],
  },
  {
    name: "Segmenter",
    options: { ...MATCHER, granularity: isOneOf("grapheme", "word", "sentence") },
    getConfig: () => "",
    getMethods: (segmenter: Intl.Segmenter, literals, words, most) => {
      const methods = new Map<string, string>();
      if (!words.has("segment")) return methods;
      const texts = [...literals.strings].filter((string) => string.length <= 200);
      if (texts.length > most) return undefined;
      for (const text of texts) {
        methods.set(`"segment", <<${getUnitsOf(text)}>>`, getSegments(segmenter, text));
      }
      return methods;
    },
    callers: [],
  },
  {
    name: "Collator",
    options: {
      usage: isOneOf("sort", "search"),
      ...MATCHER,
      collation: isTypeSequence,
      numeric: isBoolean,
      caseFirst: isOneOf("upper", "lower", "false"),
      sensitivity: isOneOf("base", "accent", "case", "variant"),
      ignorePunctuation: isBoolean,
    },
    getConfig: () => "",
    getMethods: (collator: Intl.Collator, literals, words, most) => {
      const methods = new Map<string, string>();
      if (!words.has("compare") && !words.has("localeCompare")) return methods;
      const strings = [...literals.arguments].filter((text) => text.length <= 40);
      if (strings.length > most || strings.length ** 2 > MOST_COMPARES) return undefined;
      const count = strings.length;
      const order = Array.from({ length: count }, (_unused, index) => index);
      order.sort((left, right) => collator.compare(strings[left], strings[right]));
      const ranks = new Int32Array(count);
      let rank = 0;
      for (let pos = 0; pos < count; pos++) {
        if (pos > 0) {
          const comparison = collator.compare(strings[order[pos]], strings[order[pos - 1]]);
          if (comparison < 0) return undefined;
          if (comparison > 0) rank = pos;
        }
        ranks[order[pos]] = rank;
      }
      for (let index = 0; index < count; index++) {
        methods.set(
          `"rank", <<${getUnitsOf(strings[index])}>>`,
          `[found |-> "rank", rank |-> ${ranks[index]}]`,
        );
      }
      return methods;
    },
    callers: ["localeCompare"],
  },
];

const isStringLike: Validator = (value) => typeof value === "string" || isInteger(value);
const TEMPORAL_FORMAT_OPTIONS = [
  "weekday",
  "era",
  "year",
  "month",
  "day",
  "dayPeriod",
  "hour",
  "minute",
  "second",
  "fractionalSecondDigits",
  "timeZoneName",
  "formatMatcher",
  "dateStyle",
  "timeStyle",
];

const DATE_FIELDS = ["weekday", "year", "month", "day"];
const TIME_FIELDS = ["dayPeriod", "hour", "minute", "second", "fractionalSecondDigits"];
const DATE_DEFAULTS = { year: "numeric", month: "numeric", day: "numeric" };
const TIME_DEFAULTS = { hour: "numeric", minute: "numeric", second: "numeric" };

const ZONED_DEFAULTS = { ...DATE_DEFAULTS, ...TIME_DEFAULTS, timeZoneName: "short" };
const TEMPORAL_KINDS: Record<string, { fields: string[]; defaults: Record<string, string> }> = {
  PlainDate: { fields: DATE_FIELDS, defaults: DATE_DEFAULTS },
  PlainTime: { fields: TIME_FIELDS, defaults: TIME_DEFAULTS },
  PlainDateTime: {
    fields: [...DATE_FIELDS, ...TIME_FIELDS],
    defaults: { ...DATE_DEFAULTS, ...TIME_DEFAULTS },
  },
  PlainYearMonth: { fields: ["year", "month"], defaults: { year: "numeric", month: "numeric" } },
  PlainMonthDay: { fields: ["month", "day"], defaults: { month: "numeric", day: "numeric" } },
  Instant: {
    fields: [...DATE_FIELDS, ...TIME_FIELDS, "timeZoneName"],
    defaults: { ...DATE_DEFAULTS, ...TIME_DEFAULTS },
  },
  ZonedDateTime: {
    fields: [...DATE_FIELDS, ...TIME_FIELDS, "timeZoneName"],
    defaults: ZONED_DEFAULTS,
  },
};

const isStyleOfKind = (kind: string, bag: Record<string, unknown>) => {
  if (kind === "Instant" || kind === "ZonedDateTime") return true;
  const isZoneless = bag.timeStyle !== "full" && bag.timeStyle !== "long";
  if (kind === "PlainDateTime") return isZoneless;
  if (kind === "PlainDate") return bag.timeStyle === undefined;
  return kind === "PlainTime" && bag.dateStyle === undefined && isZoneless;
};

const getTemporalTime = (kind: string, value: object) => {
  if (kind === "Instant" || kind === "ZonedDateTime")
    return Number(Reflect.get(value, "epochMilliseconds"));
  const text = String(
    Reflect.apply(Reflect.get(value, "toString"), value, [{ calendarName: "always" }]),
  ).replace(/\[.*$/, "");
  const date = kind === "PlainTime" ? `1970-01-01T${text}` : text;
  return HOST_BUILTINS.Date.parse(date.includes("T") ? `${date.slice(0, 26)}Z` : `${date}T12:00Z`);
};

const getTemporalFormat = (value: object, bag: Record<string, unknown>, hostTimeZone: string) => {
  const kind = /^\[object Temporal\.(\w+)\]$/.exec(Object.prototype.toString.call(value))?.[1];
  const shape = kind === undefined ? undefined : TEMPORAL_KINDS[kind];
  if (kind === undefined || shape === undefined) return undefined;
  const calendar: unknown = Reflect.get(value, "calendarId");
  const isPartial = kind === "PlainYearMonth" || kind === "PlainMonthDay";
  if (calendar !== "gregory" && (isPartial || (calendar ?? "iso8601") !== "iso8601"))
    return undefined;
  const given = TEMPORAL_FORMAT_OPTIONS.filter(
    (option) => bag[option] !== undefined && option !== "formatMatcher",
  );
  const isStyled = bag.dateStyle !== undefined || bag.timeStyle !== undefined;
  if (isStyled ? !isStyleOfKind(kind, bag) : given.some((name) => !shape.fields.includes(name)))
    return undefined;
  if (given.length === 1 && given[0] === "timeZoneName") return undefined;
  // V8 leaves out hour12 and pads other fields where it formats a Temporal value without a style.
  const isPadded = given.some((name) => bag[name] === "2-digit");
  if (!isStyled && (isPadded || bag.hour12 !== undefined || bag.hourCycle !== undefined))
    return undefined;
  const isPlain = kind.startsWith("Plain");
  if (kind === "ZonedDateTime" && bag.timeZone !== undefined) return undefined;
  const zone =
    kind === "Instant" ? (bag.timeZone ?? hostTimeZone) : Reflect.get(value, "timeZoneId");
  return {
    time: getTemporalTime(kind, value),
    options: {
      ...bag,
      ...(given.length === 0 ? shape.defaults : undefined),
      timeZone: isPlain ? "UTC" : zone,
    },
  };
};

const TEMPORAL_LOCALES = new Set(["en", "en-US"]);

const getTemporalAnswer = (
  value: object,
  locale: string | string[] | undefined,
  requested: readonly string[],
  bag: Record<string, unknown>,
  hostTimeZone: string,
  agreement: IntlAgreement | undefined,
) => {
  if (agreement === undefined) {
    return getAnswer(() =>
      getValue(Reflect.apply(Reflect.get(value, "toLocaleString"), value, [locale, bag])),
    );
  }
  return getAnswer(() => {
    const isEnglish = TEMPORAL_LOCALES.has(requested[0] ?? agreement.locale);
    const format = isEnglish ? getTemporalFormat(value, bag, hostTimeZone) : undefined;
    return format !== undefined &&
      agreement.isKnown("DateTimeFormat", requested, format.options, "text")
      ? getValue(
          new HOST_BUILTINS.Intl.DateTimeFormat(
            getHostLocales([...requested], requested.length === 0, agreement),
            format.options,
          ).format(format.time),
        )
      : undefined;
  });
};

const getTemporalEntries = (
  literals: Literals,
  hostTimeZone: string,
  agreement: IntlAgreement | undefined,
) => {
  const entries = new Map<string, string>();
  const service = SERVICES.find((candidate) => candidate.name === "DateTimeFormat");
  if (service === undefined) return entries;
  const bags = getBags(service, literals);
  const locales = getLocaleCandidates(
    { ...service, name: "toLocaleString", callers: [] },
    literals,
  );
  for (const [key, value] of literals.temporals) {
    for (const locale of locales) {
      const requested = getCanonical(locale);
      if (requested === undefined) continue;
      for (const bag of bags) {
        const read = [
          ...["localeMatcher", "calendar", "numberingSystem"].map((option) =>
            bag[option] === undefined ? "Empty" : getTlaValue(String(bag[option])),
          ),
          bag.hour12 === undefined ? "Empty" : getTlaValue(Boolean(bag.hour12)),
          bag.hourCycle === undefined ? "Empty" : getTlaValue(String(bag.hourCycle)),
          bag.timeZone === undefined ? "Empty" : getTlaValue(String(bag.timeZone)),
          ...TEMPORAL_FORMAT_OPTIONS.map((option) =>
            bag[option] === undefined
              ? "Empty"
              : option === "fractionalSecondDigits"
                ? String(Math.floor(Number(bag[option])))
                : getTlaValue(String(bag[option])),
          ),
        ];
        if (entries.size > MOST_ENTRIES) break;
        const answer = getTemporalAnswer(value, locale, requested, bag, hostTimeZone, agreement);
        if (answer !== undefined && entries.size <= MOST_ENTRIES) {
          entries.set(
            `<<"Temporal", <<<<${requested.map(getUnitsOf).join(", ")}>>, <<${read.join(", ")}>>>>, "toLocaleString", <<${key}>>>>`,
            answer,
          );
        }
      }
    }
  }
  return entries;
};

const isZoneKnown = (hostTimeZone: string, bag: Record<string, unknown>) =>
  hostTimeZone === "UTC" || bag.timeZone !== undefined;

const getDateMethodBag = (method: string, bag: Record<string, unknown>) => {
  if (bag.dateStyle !== undefined || bag.timeStyle !== undefined) return bag;
  const hasDate = DATE_FIELDS.some((field) => bag[field] !== undefined);
  const hasTime = TIME_FIELDS.some((field) => bag[field] !== undefined);
  if (method === "toLocaleDateString") return hasDate ? bag : { ...bag, ...DATE_DEFAULTS };
  if (method === "toLocaleTimeString") return hasTime ? bag : { ...bag, ...TIME_DEFAULTS };
  return hasDate || hasTime ? bag : { ...bag, ...DATE_DEFAULTS, ...TIME_DEFAULTS };
};

const RANGE_METHODS = ["formatRange", "formatRangeToParts", "selectRange"];
// Bun isolates the items of some lists with the code units 8296 and 8297.
const ISOLATES = /\b829[67]\b/;

const isMethodKnown = (method: string, answer: string | undefined) =>
  !RANGE_METHODS.includes(method) && !(answer !== undefined && ISOLATES.test(answer));

const DATE_METHODS = ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"];
const MAX_DATE_FORMAT_CONFIG_CACHE = 2048;
const dateFormatConfigCache = new Map<string, Map<number, string | undefined>>();

const getDateEntries = (
  literals: Literals,
  words: ReadonlySet<string>,
  hostTimeZone: string,
  agreement: IntlAgreement | undefined,
) => {
  const entries = new Map<string, string>();
  const service = SERVICES.find((candidate) => candidate.name === "DateTimeFormat");
  const methods = DATE_METHODS.filter((method) => words.has(method));
  if (service === undefined || methods.length === 0 || !words.has("Date")) return entries;
  const times = [...new Set([...getNumbers(literals), ...literals.times].map(getTimeClip))].filter(
    (time) => !Number.isNaN(time),
  );
  const timeArgs = times.map(getNumberArgument);
  const bags = getBags(service, literals).filter((bag) => isZoneKnown(hostTimeZone, bag));
  const bagKeys = bags.map(getBagCacheKey);
  const bagReads = bags.map((bag, idx) => getCachedRead(service, bag, bagKeys[idx]));
  for (const method of methods) {
    for (const locales of getLocaleCandidates(
      { ...service, name: method, callers: [] },
      literals,
    )) {
      const requested = getCanonical(locales);
      if (requested === undefined) continue;
      // oxlint-disable-next-line tla-ts/no-joined-keys -- a list of any length needs one text, and no locale holds the separator
      const requestedKey = requested.join(",");
      const requestedUnits = requested.map(getUnitsOf).join(", ");
      for (let bi = 0; bi < bags.length; bi++) {
        const read = bagReads[bi];
        if (read === undefined) continue;
        const bag = bags[bi];
        if (
          agreement?.isKnown("DateTimeFormat", requested, getDateMethodBag(method, bag), "text") ===
          false
        ) {
          continue;
        }
        // oxlint-disable-next-line tla-ts/no-joined-keys -- the cache drops its oldest entry, which nested tables would change
        const cfgKey = `${method}\0${requestedKey}\0${bagKeys[bi]}`;
        let timeCache = dateFormatConfigCache.get(cfgKey);
        if (timeCache === undefined) {
          timeCache = new Map();
          if (dateFormatConfigCache.size >= MAX_DATE_FORMAT_CONFIG_CACHE) {
            const oldest = dateFormatConfigCache.keys().next().value;
            if (oldest !== undefined) dateFormatConfigCache.delete(oldest);
          }
          dateFormatConfigCache.set(cfgKey, timeCache);
        }
        const keyPrefix = `<<"Date", <<<<${requestedUnits}>>, ${read}>>, "${method}", <<`;
        const dateFn = Reflect.get(HOST_BUILTINS.Date.prototype, method);
        const hostLocales = getHostLocales(locales, requested.length === 0, agreement);
        for (let ti = 0; ti < times.length; ti++) {
          if (entries.size > MOST_ENTRIES) break;
          const time = times[ti];
          let answer: string | undefined;
          if (timeCache.has(time)) {
            answer = timeCache.get(time);
          } else {
            answer = getAnswer(() =>
              getValue(Reflect.apply(dateFn, new HOST_BUILTINS.Date(time), [hostLocales, bag])),
            );
            if (timeCache.size < 4096) timeCache.set(time, answer);
          }
          if (answer !== undefined && entries.size <= MOST_ENTRIES) {
            entries.set(`${keyPrefix}${timeArgs[ti]}>>>>`, answer);
          }
        }
      }
    }
  }
  return entries;
};

const LOCALE_OPTIONS: Record<string, Validator> = {
  language: isStringLike,
  script: isStringLike,
  region: isStringLike,
  calendar: isStringLike,
  collation: isStringLike,
  firstDayOfWeek: isStringLike,
  hourCycle: isOneOf("h11", "h12", "h23", "h24"),
  caseFirst: isOneOf("upper", "lower", "false"),
  numeric: isBoolean,
  numberingSystem: isStringLike,
};
const LOCALE_GETTERS = [
  "baseName",
  "calendar",
  "caseFirst",
  "collation",
  "firstDayOfWeek",
  "hourCycle",
  "language",
  "numberingSystem",
  "numeric",
  "region",
  "script",
];
const LOCALE_INFO = [
  "getCalendars",
  "getCollations",
  "getHourCycles",
  "getNumberingSystems",
  "getTextInfo",
  "getTimeZones",
  "getWeekInfo",
];
const LOCALE_STEPS = 3;

const getLocaleConfig = (tag: string, bag: Record<string, unknown>) =>
  `<<${getUnitsOf(tag)}, <<${Object.keys(LOCALE_OPTIONS)
    .map((key) =>
      bag[key] === undefined
        ? "Empty"
        : key === "numeric"
          ? getTlaValue(Boolean(bag[key]))
          : getTlaValue(String(bag[key])),
    )
    .join(", ")}>>>>`;

type LocaleConstruct = { kind: "locale"; locale: Intl.Locale } | { kind: "error"; error: string };

const getLocaleConstruct = (tag: string, bag: Record<string, unknown>): LocaleConstruct => {
  try {
    return { kind: "locale", locale: new HOST_BUILTINS.Intl.Locale(tag, bag) };
  } catch (error) {
    return {
      kind: "error",
      error: `[found |-> "error", error |-> "${getErrorName(error)}"]`,
    };
  }
};

const getLocaleAnswer = (
  locale: Intl.Locale,
  method: string,
  agreement: IntlAgreement | undefined,
) => {
  if (method === "construct")
    return `[found |-> "value", value |-> Str(${getUnitsOf(locale.toString())})]`;
  if (LOCALE_GETTERS.includes(method)) return getValue(Reflect.get(locale, method));
  if (LOCALE_INFO.includes(method)) {
    const week = method === "getWeekInfo" ? agreement?.getWeekInfo(locale.toString()) : undefined;
    if (method === "getWeekInfo" && agreement !== undefined && week === undefined) return undefined;
    return getAnswer(() => {
      const value: unknown = week ?? Reflect.apply(Reflect.get(locale, method), locale, []);
      if (Array.isArray(value)) return getArray(value);
      if (typeof value === "object" && value !== null) {
        const pairs = Object.entries(value).map((entry) => [entry[0], getJsTlaValue(entry[1])]);
        return pairs.some((pair) => pair[1] === undefined)
          ? undefined
          : `[found |-> "options", pairs |-> <<${pairs.map((entry) => `<<${getUnitsOf(String(entry[0]))}, ${entry[1]}>>`).join(", ")}>>]`;
      }
      return getValue(value);
    });
  }
  return `[found |-> "value", value |-> Str(${getUnitsOf(String(Reflect.apply(Reflect.get(locale, method), locale, [])))})]`;
};

// Bun's Intl.Locale keeps a tag's old language, and its weeks and hour cycles differ from V8's.
const DIFFERING_LOCALE_METHODS = ["getHourCycles"];

const isLocaleMethodKnown = (tag: string, method: string, agreement: IntlAgreement | undefined) => {
  if (agreement === undefined) return true;
  const canonical = getCanonical(tag)?.[0];
  return (
    (canonical === undefined ||
      (canonical.split("-")[0] === tag.split("-")[0].toLowerCase() &&
        canonical === HOST_BUILTINS.Intl.getCanonicalLocales(tag)[0])) &&
    !DIFFERING_LOCALE_METHODS.includes(method)
  );
};

const getLocaleEntries = (literals: Literals, agreement: IntlAgreement | undefined) => {
  const entries = new Map<string, string>();
  const service = { name: "Locale", options: LOCALE_OPTIONS, callers: [] };
  const bags = getBags(service, literals);
  const record = (tag: string, bag: Record<string, unknown>) => {
    const config = getLocaleConfig(tag, bag);
    if (entries.has(`<<"Locale", ${config}, "construct", <<>>>>`) || entries.size > MOST_ENTRIES) {
      return [];
    }
    const constructed = getLocaleConstruct(tag, bag);
    if (constructed.kind === "error") {
      entries.set(`<<"Locale", ${config}, "construct", <<>>>>`, constructed.error);
      return [];
    }
    const locale = constructed.locale;
    for (const method of ["construct", ...LOCALE_GETTERS, ...LOCALE_INFO]) {
      const answer = getLocaleAnswer(locale, method, agreement);
      if (answer !== undefined && isLocaleMethodKnown(tag, method, agreement)) {
        entries.set(`<<"Locale", ${config}, "${method}", <<>>>>`, answer);
      }
    }
    return ["maximize", "minimize"].map((method) => {
      const made = String(Reflect.apply(Reflect.get(locale, method), locale, []));
      entries.set(
        `<<"Locale", ${config}, "${method}", <<>>>>`,
        `[found |-> "value", value |-> Str(${getUnitsOf(made)})]`,
      );
      return made;
    });
  };
  const tags = getLocaleCandidates(service, literals).filter(
    (tag): tag is string => typeof tag === "string",
  );
  const step = (made: readonly string[], left: number): void => {
    const next = [...new Set(made)].flatMap((tag) => bags.flatMap((bag) => record(tag, bag)));
    if (left > 1 && next.length > 0) step(next, left - 1);
  };
  step(tags, LOCALE_STEPS);
  return entries;
};

const RESOLVING = new Set(["NumberFormat", "PluralRules", "DurationFormat"]);

const EMPTY = Symbol("Empty");
type Decoded = string | number | boolean | typeof EMPTY | readonly Decoded[];

const decode = (value: Value): Decoded | undefined => {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (isModelValue(value)) return value.name === "Empty" ? EMPTY : undefined;
  const elements = getSequenceElements(value);
  if (elements === undefined) return undefined;
  const decoded: Decoded[] = [];
  for (const element of elements) {
    const inner = decode(element);
    if (inner === undefined) return undefined;
    decoded.push(inner);
  }
  return decoded;
};

const getList = (decoded: Decoded | undefined): readonly Decoded[] =>
  Array.isArray(decoded) ? decoded : [];

const getText = (decoded: Decoded | undefined) =>
  Array.isArray(decoded) && decoded.every((unit) => typeof unit === "number")
    ? decodeCodeUnits(decoded)
    : undefined;

const getOption = (decoded: Decoded | undefined) =>
  typeof decoded === "boolean" || typeof decoded === "number" ? decoded : getText(decoded);

const getDecodedNumber = (decoded: Decoded | undefined) => {
  const parts = getList(decoded);
  const text = getText(parts[1]);
  if (parts[0] !== "number" || text === undefined) return undefined;
  const value = parts[2] === true ? -0 : Number(text);
  return getNumberArgument(value) ===
    `<<"number", ${getUnitsOf(text)}, ${parts[2] === true ? "TRUE" : "FALSE"}>>`
    ? { value, key: getNumberArgument(value) }
    : undefined;
};

const getDecodedMathematical = (decoded: Decoded | undefined) => {
  const parts = getList(decoded);
  const text = getText(parts[1]);
  if (text === undefined) return undefined;
  if (parts[0] === "bigint" && /^-?\d+$/.test(text)) {
    return { value: BigInt(text), key: `<<"bigint", ${getUnitsOf(text)}>>` };
  }
  if (parts[0] === "string") return { value: text, key: `<<"string", ${getUnitsOf(text)}>>` };
  return getDecodedNumber(decoded);
};

const getDurationArgument = (decoded: Decoded | undefined) => {
  const parts = getList(decoded);
  const fields = getList(parts[1]).map(getText);
  if (parts[0] !== "duration" || fields.length !== DURATION_FIELDS.length) return undefined;
  const values = fields.map((field) =>
    field !== undefined && /^-?\d+$/.test(field) && Number.isSafeInteger(Number(field))
      ? Number(field)
      : undefined,
  );
  if (values.some((value) => value === undefined)) return undefined;
  const value = Object.fromEntries(DURATION_FIELDS.map((field, index) => [field, values[index]]));
  const key = getDurationKey(value);
  return key === undefined ? undefined : { value, key };
};

const getBag = (keys: readonly string[], values: readonly Decoded[]) =>
  Object.fromEntries(
    keys.flatMap((key, index) => {
      const value = getOption(values[index]);
      return value === undefined
        ? []
        : [[key, value === "false" && key === "useGrouping" ? false : value]];
    }),
  );

const DIGIT_OPTIONS = [
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
];

const getWithout = (bag: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(bag).filter((entry) => !keys.includes(entry[0])));

const getResolvingBags = (bag: Record<string, unknown>) => [
  getWithout(bag, [...DIGIT_OPTIONS, "roundingPriority"]),
  getWithout(bag, ["minimumSignificantDigits", "maximumSignificantDigits"]),
  getWithout(bag, ["minimumFractionDigits", "maximumFractionDigits"]),
  bag,
];

const getConfigBags = (name: string, config: readonly Decoded[]) => {
  const matcher = getText(config[1]);
  if (name === "NumberFormat") {
    return getResolvingBags({
      localeMatcher: matcher,
      ...getBag(["numberingSystem"], [config[2]]),
      ...getBag(NUMBER_FORMAT_SLOTS, getList(config[3])),
    });
  }
  if (name === "PluralRules") {
    return getResolvingBags({
      localeMatcher: matcher,
      ...getBag(PLURAL_RULES_SLOTS, getList(config[2])),
    });
  }
  if (name === "DurationFormat") {
    return [
      {
        ...getBag(["localeMatcher", "numberingSystem", "style"], config.slice(1, 4)),
        ...getBag(
          DURATION_FIELDS.flatMap((field) => [field, `${field}Display`]),
          getList(config[4]),
        ),
        ...getBag(["fractionalDigits"], [config[5]]),
      },
    ];
  }
  const service = SERVICES.find((candidate) => candidate.name === name);
  return service === undefined ? [] : [getBag(Object.keys(service.options), getList(config[1]))];
};

type Constructed = { kind: "object"; object: LocaleInformation } | { kind: "error"; error: string };

const getHostLocales = <Requested>(
  requested: Requested,
  isDefault: boolean,
  agreement: IntlAgreement | undefined,
) => (isDefault && agreement !== undefined ? [agreement.locale] : requested);

// Bun's default locale is always en-US, so the environment's is named, and resolvedOptions gives a default in full.
const construct = (
  Constructor: LocaleConstructor,
  requested: unknown,
  isDefault: boolean,
  bag: Record<string, unknown>,
  agreement: IntlAgreement | undefined,
) => {
  const object = new Constructor(getHostLocales(requested, isDefault, agreement), bag);
  if (isDefault && agreement !== undefined) {
    const options = { ...object.resolvedOptions(), locale: agreement.locale };
    Object.defineProperty(object, "resolvedOptions", { value: () => options });
  }
  return object;
};

const getConstructed = (
  name: string,
  requested: string[],
  bag: Record<string, unknown>,
  agreement: IntlAgreement | undefined,
): Constructed => {
  const Constructor: LocaleConstructor = Reflect.get(HOST_BUILTINS.Intl, name);
  try {
    return {
      kind: "object",
      object: construct(Constructor, requested, requested.length === 0, bag, agreement),
    };
  } catch (error) {
    return {
      kind: "error",
      error: `[found |-> "error", error |-> "${getErrorName(error)}"]`,
    };
  }
};

const getOptionsAnswer = (object: LocaleInformation) => {
  const pairs = Object.entries({ ...object.resolvedOptions() }).map((entry) => [
    entry[0],
    getJsTlaValue(entry[1]),
  ]);
  return pairs.some((pair) => pair[1] === undefined)
    ? undefined
    : `[found |-> "options", pairs |-> <<${pairs.map((entry) => `<<${getUnitsOf(String(entry[0]))}, ${entry[1]}>>`).join(", ")}>>]`;
};

const getPartsAnswer = (object: object, method: string, args: unknown[]) =>
  getAnswer(() => {
    const parts: unknown = Reflect.apply(Reflect.get(object, method), object, args);
    return Array.isArray(parts) ? getParts(parts) : undefined;
  });

const getServiceMethod = (
  name: string,
  object: LocaleInformation,
  method: string,
  args: readonly Decoded[],
  hasKnownZone: boolean,
): { args: string; answer: string | undefined } | undefined => {
  if (method === "resolvedOptions" && args.length === 0) {
    return { args: "<<>>", answer: getOptionsAnswer(object) };
  }
  if (name === "DurationFormat" && method === "construct" && args.length === 0) {
    return { args: "<<>>", answer: `[found |-> "value", value |-> True]` };
  }
  if (name === "NumberFormat" && method === "formatToParts" && args.length === 1) {
    const value = getDecodedMathematical(args[0]);
    return value === undefined
      ? undefined
      : { args: `<<${value.key}>>`, answer: getPartsAnswer(object, method, [value.value]) };
  }
  if (
    (name === "NumberFormat" || (name === "DateTimeFormat" && hasKnownZone)) &&
    method === "formatRangeToParts" &&
    args.length === 2
  ) {
    const getKey = name === "NumberFormat" ? getDecodedMathematical : getDecodedNumber;
    const start = getKey(args[0]);
    const end = getKey(args[1]);
    return start === undefined || end === undefined
      ? undefined
      : {
          args: `<<${start.key}, ${end.key}>>`,
          answer: getPartsAnswer(object, method, [start.value, end.value]),
        };
  }
  if (
    name === "DateTimeFormat" &&
    method === "formatToParts" &&
    args.length === 1 &&
    hasKnownZone
  ) {
    const time = getDecodedNumber(args[0]);
    return time === undefined
      ? undefined
      : { args: `<<${time.key}>>`, answer: getPartsAnswer(object, method, [time.value]) };
  }
  if (name === "PluralRules" && (method === "select" || method === "selectRange")) {
    const values = args.map(getDecodedNumber);
    if (values.length !== (method === "select" ? 1 : 2)) return undefined;
    const keys = values.flatMap((value) => (value === undefined ? [] : [value]));
    return keys.length === values.length
      ? {
          args: `<<${keys.map((value) => value.key).join(", ")}>>`,
          answer: getAnswer(() =>
            getValue(
              Reflect.apply(
                Reflect.get(object, method),
                object,
                keys.map((value) => value.value),
              ),
            ),
          ),
        }
      : undefined;
  }
  if (name === "ListFormat" && method === "formatToParts" && args.length === 1) {
    const list = getList(args[0]).map(getText);
    const texts = list.flatMap((item) => (item === undefined ? [] : [item]));
    return texts.length === list.length
      ? {
          args: `<<<<${texts.map(getUnitsOf).join(", ")}>>>>`,
          answer: getPartsAnswer(object, method, [texts]),
        }
      : undefined;
  }
  if (name === "RelativeTimeFormat" && method === "formatToParts" && args.length === 2) {
    const value = getDecodedNumber(args[0]);
    const unit = getText(args[1]);
    return value !== undefined && unit !== undefined
      ? {
          args: `<<${value.key}, ${getUnitsOf(unit)}>>`,
          answer: getPartsAnswer(object, method, [value.value, unit]),
        }
      : undefined;
  }
  if (object instanceof HOST_BUILTINS.Intl.DisplayNames && method === "of" && args.length === 1) {
    const code = getText(args[0]);
    return code === undefined
      ? undefined
      : { args: `<<${getUnitsOf(code)}>>`, answer: getAnswer(() => getValue(object.of(code))) };
  }
  if (name === "DurationFormat" && method === "formatToParts" && args.length === 1) {
    const duration = getDurationArgument(args[0]);
    return duration === undefined
      ? undefined
      : { args: `<<${duration.key}>>`, answer: getPartsAnswer(object, method, [duration.value]) };
  }
  if (object instanceof HOST_BUILTINS.Intl.Segmenter && method === "segment" && args.length === 1) {
    const text = getText(args[0]);
    if (text === undefined) return undefined;
    return { args: `<<${getUnitsOf(text)}>>`, answer: getSegments(object, text) };
  }
  return undefined;
};

const getServiceAnswer = (
  name: string,
  config: readonly Decoded[],
  method: string,
  args: readonly Decoded[],
  isKey: (text: string) => boolean,
  timeZone: string,
  agreement: IntlAgreement | undefined,
) => {
  const requested = getList(config[0]).map(getText);
  if (requested.some((tag) => tag === undefined)) return undefined;
  const tags = requested.flatMap((tag) => (tag === undefined ? [] : [tag]));
  const units = tags.map(getUnitsOf).join(", ");
  const service = SERVICES.find((candidate) => candidate.name === name);
  if (service === undefined) return undefined;
  for (const bag of getConfigBags(name, config)) {
    const constructed = getConstructed(name, tags, bag, agreement);
    const read =
      constructed.kind === "object"
        ? RESOLVING.has(name)
          ? service.getConfig(bag, { ...constructed.object.resolvedOptions() })
          : getRead(service, bag)
        : name === "DurationFormat"
          ? service.getConfig(bag, {})
          : undefined;
    if (read === undefined) continue;
    const key = (methodArgs: string) =>
      `<<"${name}", <<<<${units}>>, ${read}>>, "${method}", ${methodArgs}>>`;
    if (constructed.kind === "error" && isKey(key("<<>>"))) {
      return { key: key("<<>>"), answer: method === "construct" ? constructed.error : undefined };
    }
    const found =
      constructed.kind === "object"
        ? getServiceMethod(name, constructed.object, method, args, isZoneKnown(timeZone, bag))
        : undefined;
    if (found !== undefined && isKey(key(found.args))) {
      const isKnown =
        agreement === undefined ||
        (isMethodKnown(method, found.answer) &&
          agreement.isKnown(name, tags, bag, method === "resolvedOptions" ? "options" : "text"));
      return { key: key(found.args), answer: isKnown ? found.answer : undefined };
    }
  }
  return undefined;
};

const getLocaleKeyAnswer = (
  config: readonly Decoded[],
  method: string,
  agreement: IntlAgreement | undefined,
) => {
  const tag = getText(config[0]);
  if (tag === undefined || !isLocaleMethodKnown(tag, method, agreement)) return undefined;
  const bag = getBag(Object.keys(LOCALE_OPTIONS), getList(config[1]));
  const constructed = getLocaleConstruct(tag, bag);
  const answer =
    constructed.kind === "locale"
      ? getLocaleAnswer(constructed.locale, method, agreement)
      : method === "construct"
        ? constructed.error
        : undefined;
  return { key: `<<"Locale", ${getLocaleConfig(tag, bag)}, "${method}", <<>>>>`, answer };
};

const getSupportedValues = (
  key: string,
  agreement: IntlAgreement | undefined,
): readonly unknown[] => {
  const values: unknown =
    agreement?.getSupportedValues(key) ??
    Reflect.apply(Reflect.get(HOST_BUILTINS.Intl, "supportedValuesOf"), undefined, [key]);
  return Array.isArray(values) ? values : [];
};

const getDecodedAnswer = (
  key: readonly Decoded[],
  isKey: (text: string) => boolean,
  timeZone: string,
  agreement: IntlAgreement | undefined,
): { key: string; answer: string | undefined } | undefined => {
  const name = key[0];
  if (name === "currencyDigits") {
    const code = getText(key[1]);
    return code === undefined || !/^[A-Z]{3}$/.test(code)
      ? undefined
      : {
          key: `<<"currencyDigits", ${getUnitsOf(code)}>>`,
          answer: `[found |-> "digits", digits |-> ${agreement?.getCurrencyDigits(code) ?? getCurrencyDigits(code)}]`,
        };
  }
  const config = getList(key[1]);
  const method = key[2];
  const args = getList(key[3]);
  if (key.length !== 4 || typeof name !== "string" || typeof method !== "string") return undefined;
  if (name === "Locale") return getLocaleKeyAnswer(config, method, agreement);
  if (name === "String" && (method === "toLocaleLowerCase" || method === "toLocaleUpperCase")) {
    const tags = getList(config[0]).map(getText);
    const text = getText(args[0]);
    if (text === undefined || tags.length === 0 || tags.some((tag) => tag === undefined))
      return undefined;
    return {
      key: `<<"String", <<<<${tags.map((tag) => getUnitsOf(tag ?? "")).join(", ")}>>>>, "${method}", <<${getUnitsOf(text)}>>>>`,
      answer: getValue(Reflect.apply(Reflect.get(String.prototype, method), text, [tags])),
    };
  }
  if (name === "Date" && DATE_METHODS.includes(method)) {
    const service = SERVICES.find((candidate) => candidate.name === "DateTimeFormat");
    const tags = getList(config[0]).map(getText);
    const time = getDecodedNumber(args[0]);
    if (service === undefined || time === undefined || tags.some((tag) => tag === undefined))
      return undefined;
    const bag = getBag(Object.keys(service.options), getList(config[1]));
    const read = getRead(service, bag);
    return read === undefined ||
      !isZoneKnown(timeZone, bag) ||
      agreement?.isKnown(
        "DateTimeFormat",
        tags.map((tag) => tag ?? ""),
        getDateMethodBag(method, bag),
        "text",
      ) === false
      ? undefined
      : {
          key: `<<"Date", <<<<${tags.map((tag) => getUnitsOf(tag ?? "")).join(", ")}>>, ${read}>>, "${method}", <<${time.key}>>>>`,
          answer: getAnswer(() =>
            getValue(
              Reflect.apply(
                Reflect.get(HOST_BUILTINS.Date.prototype, method),
                new HOST_BUILTINS.Date(time.value),
                [getHostLocales(tags, tags.length === 0, agreement), bag],
              ),
            ),
          ),
        };
  }
  if (name === "Intl" && method === "supportedValuesOf") {
    const asked = getText(args[0]);
    return asked === undefined
      ? undefined
      : {
          key: `<<"Intl", <<>>, "supportedValuesOf", <<${getUnitsOf(asked)}>>>>`,
          answer: getAnswer(() => getArray(getSupportedValues(asked, agreement))),
        };
  }
  return getServiceAnswer(name, config, method, args, isKey, timeZone, agreement);
};

const getSpacelessText = (text: string) => text.replaceAll(/\s/g, "");

export const getIntlAnswer = (
  key: Value,
  timeZone: string,
  agreement: IntlAgreement | undefined,
) => {
  const decoded = decode(key);
  const text = getSpacelessText(formatValue(key));
  const isKey = (made: string) => getSpacelessText(made) === text;
  const found = Array.isArray(decoded)
    ? getDecodedAnswer(decoded, isKey, timeZone, agreement)
    : undefined;
  return found !== undefined && isKey(found.key) ? found.answer : undefined;
};

const MAX_CURRENCY_DIGITS_CACHE = 2048;
const currencyDigitsCache = new Map<string, number>();

const getCurrencyDigits = (code: string): number => {
  const upper = code.toUpperCase();
  const cached = currencyDigitsCache.get(upper);
  if (cached !== undefined) return cached;
  const digits =
    new HOST_BUILTINS.Intl.NumberFormat("en", {
      style: "currency",
      currency: upper,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  if (currencyDigitsCache.size < MAX_CURRENCY_DIGITS_CACHE) {
    currencyDigitsCache.set(upper, digits);
  }
  return digits;
};

const MAX_TEXT_UNITS_CACHE = 16384;
const textUnitsCache = new Map<string, string>();
const getCachedUnitsOf = (text: string): string => {
  const cached = textUnitsCache.get(text);
  if (cached !== undefined) return cached;
  const units = getUnitsOf(text);
  if (textUnitsCache.size < MAX_TEXT_UNITS_CACHE) textUnitsCache.set(text, units);
  return units;
};

const MAX_STRING_CASE_LOCALE_CACHE = 1024;
const stringCaseCache = new Map<string, Map<string, string | undefined>>();

interface GlobalTupleMatch {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}
const MAX_GLOBAL_PREFIX_TUPLE_CACHE = 4096;
const globalPrefixTupleCache = new Map<string, GlobalTupleMatch[] | null>();
const MAX_GLOBAL_SUFFIX_TUPLE_CACHE = 16384;
const globalSuffixTupleCache = new Map<string, GlobalTupleMatch[] | null>();

const MAX_ANSWER_STRINGS_CACHE = 16384;
const answerStringsCache = new Map<string, readonly string[]>();
const getAnswerStrings = (answer: string): readonly string[] => {
  const cached = answerStringsCache.get(answer);
  if (cached !== undefined) return cached;
  const out: string[] = [];
  if (answer.includes("Str(<<")) {
    for (const match of answer.matchAll(/Str\(<<([\d, ]*)>>\)/g)) {
      out.push(parsePrintedUnits(match[1]));
    }
  }
  if (answerStringsCache.size < MAX_ANSWER_STRINGS_CACHE) {
    answerStringsCache.set(answer, out);
  }
  return out;
};

const MAX_BAG_READ_CACHE = 4096;
const bagReadCache = new Map<string, string | undefined>();
const getCachedRead = (service: Service, bag: Record<string, unknown>, bagKey: string) => {
  // oxlint-disable-next-line tla-ts/no-joined-keys -- the cache counts its entries, which nested tables would change
  const key = `${service.name}\0${bagKey}`;
  if (bagReadCache.has(key)) return bagReadCache.get(key);
  const result = getRead(service, bag);
  if (bagReadCache.size < MAX_BAG_READ_CACHE) bagReadCache.set(key, result);
  return result;
};

const MAX_SUPPORTED_LOCALE_CACHE = 4096;
const unsupportedLocaleCache = new Map<string, boolean>();

interface CachedConstructedService {
  readonly kind: "object" | "error";
  readonly object?: object;
  readonly read?: string;
  readonly resolvedEntry?: string;
  readonly errorName?: string;
}

const MAX_CONSTRUCTED_SERVICE_CACHE = 4096;
const constructedServiceCache = new Map<string, CachedConstructedService>();
const formatToPartsCache = new WeakMap<object, Map<string, string | undefined>>();
const answerFormatToPartsCache = new WeakMap<object, Map<string, string | undefined>>();
const answerFormatRangeToPartsCache = new WeakMap<object, Map<string, string | undefined>>();

const getCachedFormatToParts = (format: RangeFormat, key: string, value: unknown) => {
  let cache = formatToPartsCache.get(format);
  if (cache === undefined) {
    cache = new Map();
    formatToPartsCache.set(format, cache);
  }
  if (cache.has(key)) return cache.get(key);
  const result = getParts(format.formatToParts(value));
  if (cache.size < 2048) cache.set(key, result);
  return result;
};

const getCachedAnswerFormatToParts = (format: PartsFormat, key: string, value: unknown) => {
  let cache = answerFormatToPartsCache.get(format);
  if (cache === undefined) {
    cache = new Map();
    answerFormatToPartsCache.set(format, cache);
  }
  if (cache.has(key)) return cache.get(key);
  const result = getAnswer(() => getParts(format.formatToParts(value)));
  if (cache.size < 4096) cache.set(key, result);
  return result;
};

const getCachedAnswerFormatRangeToParts = (
  format: RangeFormat,
  startKey: string,
  endKey: string,
  start: unknown,
  end: unknown,
) => {
  let cache = answerFormatRangeToPartsCache.get(format);
  if (cache === undefined) {
    cache = new Map();
    answerFormatRangeToPartsCache.set(format, cache);
  }
  // oxlint-disable-next-line tla-ts/no-joined-keys -- the cache counts its entries, which nested tables would change
  const key = `${startKey}\0${endKey}`;
  if (cache.has(key)) return cache.get(key);
  const result = getAnswer(() => getParts(format.formatRangeToParts(start, end)));
  if (cache.size < 4096) cache.set(key, result);
  return result;
};

const getBagCacheKey = (bag: Record<string, unknown>): string => {
  const keys = Object.keys(bag);
  if (keys.length === 0) return "";
  let out = "";
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = bag[k];
    out += `${k}=${typeof v}:${String(v)}\0`;
  }
  return out;
};

const MAX_HOST_INTL_RESULT_CACHE = 16;
const hostIntlResultCache = new Map<
  string,
  {
    readonly definitions: readonly {
      readonly name: string;
      readonly arity: number;
      readonly text: string;
    }[];
    readonly strings: ReadonlySet<string>;
    readonly literals: ReadonlySet<string>;
  }
>();

interface IntlDefinitionsCacheEntry {
  readonly entries: readonly (readonly [string, string])[];
  readonly learnedEntries: readonly (readonly [string, string])[];
  readonly sharedAndTableDefs: readonly {
    readonly name: string;
    readonly arity: number;
    readonly text: string;
  }[];
  readonly tableNames: readonly string[];
  readonly learnedTableNames: readonly string[];
  readonly strings: ReadonlySet<string>;
}
const MAX_INTL_DEFS_CACHE = 24;
const intlDefinitionsCache = new Map<string, IntlDefinitionsCacheEntry>();
const hashStr32 = (s: string, h: number): number => {
  const len = s.length;
  h = Math.imul(h ^ len, 16777619);
  if (len <= 32) {
    for (let i = 0; i < len; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    }
    return h;
  }
  for (let i = 0; i < 16; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  const mid = len >>> 1;
  h = Math.imul(h ^ s.charCodeAt(mid), 16777619);
  for (let i = len - 16; i < len; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  return h;
};
const computeEntriesDigest = (
  entries: ReadonlyMap<string, string>,
  learnedEntries: ReadonlyMap<string, string>,
): string => {
  let h1 = 2166136261;
  let h2 = 374761393;
  for (const [k, v] of entries) {
    h1 = hashStr32(k, h1 ^ 1);
    h1 = hashStr32(v, h1 ^ 2);
    h2 = Math.imul(h2 ^ k.length ^ (v.length << 13), 2246822519);
  }
  for (const [k, v] of learnedEntries) {
    h1 = hashStr32(k, h1 ^ 3);
    h1 = hashStr32(v, h1 ^ 4);
    h2 = Math.imul(h2 ^ k.length ^ (v.length << 11), 2246822519);
  }
  return `${entries.size}:${learnedEntries.size}:${h1 >>> 0}:${h2 >>> 0}`;
};
const entriesMapEquals = (
  map: ReadonlyMap<string, string>,
  arr: readonly (readonly [string, string])[],
): boolean => {
  if (map.size !== arr.length) return false;
  let i = 0;
  for (const [k, v] of map) {
    const pair = arr[i++];
    if (pair[0] !== k || pair[1] !== v) return false;
  }
  return true;
};

const MAX_SERVICE_ENTRIES_CACHE = 48;
const serviceEntriesCache = new Map<
  string,
  {
    readonly entries: readonly (readonly [string, string])[];
  }
>();

const computeServiceEntriesKey = (
  service: Service,
  hostTimeZone: string,
  words: ReadonlySet<string>,
  literals: Literals,
  bagKeys: readonly string[],
  supportedLocales: readonly (readonly [string, readonly string[], unknown])[],
  remainingBudget: number,
): string | undefined => {
  if (service.name === "Collator" && remainingBudget > 0) return undefined;
  let key = `${service.name}|${hostTimeZone}|M:${remainingBudget}|B:${bagKeys.join(";")}|L:${supportedLocales.map((r) => r[0]).join(";")}|W:`;
  for (const w of [
    "format",
    "formatToParts",
    "formatRange",
    "formatRangeToParts",
    "select",
    "selectRange",
    "of",
    "segment",
  ]) {
    if (words.has(w)) key += `${w},`;
  }
  if (
    service.name === "NumberFormat" ||
    service.name === "PluralRules" ||
    service.name === "DateTimeFormat" ||
    service.name === "RelativeTimeFormat"
  ) {
    key += "|N:";
    for (const k of literals.numbers.keys()) key += `${k},`;
  }
  if (service.name === "NumberFormat") {
    key += "|B:";
    for (const b of literals.bigints) key += `${b},`;
    key += "|C:";
    const currencies: string[] = [];
    const seenCurrencies = new Set<string>();
    for (const s of literals.strings) {
      if (s.length === 3 && /^[A-Za-z]{3}$/.test(s)) {
        const up = s.toUpperCase();
        if (!seenCurrencies.has(up)) {
          seenCurrencies.add(up);
          currencies.push(up);
        }
      }
    }
    currencies.sort();
    for (let i = 0; i < currencies.length; i++) key += `${currencies[i]},`;
  }
  if (service.name === "DateTimeFormat") {
    key += "|T:";
    for (const t of literals.times) key += `${t},`;
    if (literals.temporals.size > 0) {
      key += "|TM:";
      for (const k of literals.temporals.keys()) key += `${k}\0`;
    }
  }
  if (service.name === "DurationFormat") {
    key += "|D:";
    for (const k of literals.durations.keys()) key += `${k}\0`;
  }
  if (service.name === "ListFormat") {
    key += "|LS:";
    for (let i = 0; i < literals.lists.length; i++) key += `${literals.lists[i].join("\x01")}\0`;
  }
  if (
    (service.name === "DisplayNames" && words.has("of")) ||
    (service.name === "Segmenter" && words.has("segment"))
  ) {
    key += "|S:";
    for (const s of literals.strings) key += `${s.length}:${s}\0`;
  }
  return key;
};

const ALL_INTL_OPTION_KEYS = new Set<string>([
  ...Object.keys(LOCALE_OPTIONS),
  ...SERVICES.flatMap((service) => Object.keys(service.options)),
]);

const computeHostIntlCacheKey = (
  services: readonly Service[],
  isNamed: boolean,
  isLocaleRead: boolean,
  timeZone: string,
  hostTimeZone: string,
  words: ReadonlySet<string>,
  literals: Literals,
): string | undefined => {
  const serviceNames = new Set(services.map((s) => s.name));
  // oxlint-disable-next-line tla-ts/no-joined-keys -- no service or time zone holds the separator
  let key = `${services.map((s) => s.name).join(",")}|${isNamed ? 1 : 0}|${isLocaleRead ? 1 : 0}|${timeZone}|${hostTimeZone}|`;
  const relevantWords = [
    "compare",
    "localeCompare",
    "format",
    "formatToParts",
    "formatRange",
    "formatRangeToParts",
    "select",
    "selectRange",
    "of",
    "segment",
    "Locale",
    "supportedValuesOf",
    "toLocaleString",
    "toLocaleDateString",
    "toLocaleTimeString",
    "toLocaleLowerCase",
    "toLocaleUpperCase",
  ];
  for (let i = 0; i < relevantWords.length; i++) {
    if (words.has(relevantWords[i])) key += `${i},`;
  }
  const hasLowerUpperLocale =
    (words.has("toLocaleLowerCase") &&
      getLocaleCandidates({ name: "toLocaleLowerCase", callers: [] }, literals).some((l) => {
        const r = getCanonical(l);
        return r !== undefined && r.length > 0;
      })) ||
    (words.has("toLocaleUpperCase") &&
      getLocaleCandidates({ name: "toLocaleUpperCase", callers: [] }, literals).some((l) => {
        const r = getCanonical(l);
        return r !== undefined && r.length > 0;
      }));
  const hasOptionObjects = services.length > 0 || words.has("Locale");
  let hasDynamicOptionObject = false;
  if (hasOptionObjects) {
    for (let i = 0; i < literals.objects.length; i++) {
      const props = literals.objects[i].props;
      for (let j = 0; j < props.length; j++) {
        const p = props[j];
        if (p.name === null || (!p.hasLiteral && ALL_INTL_OPTION_KEYS.has(p.name))) {
          hasDynamicOptionObject = true;
          break;
        }
      }
      if (hasDynamicOptionObject) break;
    }
  }
  const needsAllStrings =
    hasDynamicOptionObject ||
    (serviceNames.has("DisplayNames") && words.has("of")) ||
    (serviceNames.has("Segmenter") && words.has("segment")) ||
    hasLowerUpperLocale;
  if (needsAllStrings) {
    key += "|S:";
    for (const s of literals.strings) key += `${s.length}:${s}\0`;
  } else {
    if (serviceNames.has("NumberFormat")) {
      key += "|C:";
      const currencies: string[] = [];
      const seenCurrencies = new Set<string>();
      const numStrings: string[] = [];
      for (const s of literals.strings) {
        if (s.length === 3 && /^[A-Za-z]{3}$/.test(s)) {
          const up = s.toUpperCase();
          if (!seenCurrencies.has(up)) {
            seenCurrencies.add(up);
            currencies.push(up);
          }
        }
        if (s.length <= 40 && /\d|Infinity/.test(s)) {
          numStrings.push(s);
        }
      }
      currencies.sort();
      for (let i = 0; i < currencies.length; i++) key += `${currencies[i]},`;
      if (numStrings.length > 0) {
        key += "|NS:";
        for (let i = 0; i < numStrings.length; i++)
          key += `${numStrings[i].length}:${numStrings[i]}\0`;
      }
    }
    if (serviceNames.has("RelativeTimeFormat")) {
      key += "|RTU:";
      for (const s of literals.strings) {
        if (/^[a-z]{3,12}$/.test(s)) key += `${s},`;
      }
    }
  }
  if (serviceNames.has("Collator") && (words.has("compare") || words.has("localeCompare"))) {
    key += "|A:";
    for (const a of literals.arguments) {
      if (a.length <= 40) key += `${a.length}:${a}\0`;
    }
  }
  if (
    serviceNames.has("NumberFormat") ||
    serviceNames.has("PluralRules") ||
    serviceNames.has("DateTimeFormat") ||
    serviceNames.has("RelativeTimeFormat") ||
    words.has("toLocaleDateString") ||
    words.has("toLocaleTimeString") ||
    words.has("toLocaleString")
  ) {
    key += "|N:";
    for (const k of literals.numbers.keys()) key += `${k},`;
  }
  if (serviceNames.has("NumberFormat")) {
    key += "|B:";
    for (const b of literals.bigints) key += `${b},`;
  }
  if (
    serviceNames.has("DateTimeFormat") ||
    words.has("toLocaleDateString") ||
    words.has("toLocaleTimeString") ||
    words.has("toLocaleString")
  ) {
    key += "|T:";
    for (const t of literals.times) key += `${t},`;
  }
  if (words.has("toLocaleString")) {
    key += "|TM:";
    for (const k of literals.temporals.keys()) key += `${k}\0`;
  }
  if (serviceNames.has("DurationFormat")) {
    key += "|D:";
    for (const k of literals.durations.keys()) key += `${k}\0`;
  }
  if (serviceNames.has("ListFormat")) {
    key += "|L:";
    for (let i = 0; i < literals.lists.length; i++) key += `${literals.lists[i].join("\x01")}\0`;
  }
  if (hasOptionObjects) {
    key += "|O:";
    const seenSigs = new Set<string>();
    for (let i = 0; i < literals.objects.length; i++) {
      const obj = literals.objects[i];
      if (seenSigs.has(obj.sig)) continue;
      let hasOptionKey = false;
      for (let j = 0; j < obj.props.length; j++) {
        const pName = obj.props[j].name;
        if (pName === null || ALL_INTL_OPTION_KEYS.has(pName)) {
          hasOptionKey = true;
          break;
        }
      }
      if (!hasOptionKey) continue;
      seenSigs.add(obj.sig);
      key += `${obj.sig}\0`;
    }
  }
  key += "|LC:";
  for (const [name, entries] of literals.locales) {
    key += `${name}=${entries.map((e) => (Array.isArray(e) ? e.join(",") : String(e))).join(";")}\0`;
  }
  key += "|OL:";
  for (const o of literals.openLocales) key += `${o},`;
  if (literals.openLocales.size > 0) {
    key += "|TS:";
    for (const s of literals.tagStrings) key += `${s.length}:${s}\0`;
    key += "|TL:";
    for (let i = 0; i < literals.tagLists.length; i++) {
      key += `${literals.tagLists[i].join("\x01")}\0`;
    }
  }
  key += "|TG:";
  for (const t of literals.tags) key += `${t},`;
  if (services.length > 0 || isNamed) {
    key += "|V:";
    for (const v of literals.values) key += `${v},`;
  }
  return key;
};

export const getHostIntl = (
  sourceFiles:
    | readonly ts.SourceFile[]
    | (() => readonly ts.SourceFile[])
    | readonly IntlSourceInput[],
  words: ReadonlySet<string>,
  learned: readonly Value[],
  timeZone: string,
  agreement: IntlAgreement | undefined,
) => {
  const entries = new Map<string, string>();
  const services = SERVICES.filter(
    (service) =>
      service.name in Intl && [service.name, ...service.callers].some((word) => words.has(word)),
  );
  const isNamed = [
    "Locale",
    "toLocaleLowerCase",
    "toLocaleUpperCase",
    "toLocaleDateString",
    "toLocaleTimeString",
  ].some((word) => words.has(word));
  const isLocaleRead = ["Intl", "toLocaleString", "localeCompare"].some((word) => words.has(word));
  const literals =
    services.length === 0 && !isNamed && !isLocaleRead
      ? getLiterals([])
      : typeof sourceFiles === "function"
        ? getLiterals(sourceFiles())
        : sourceFiles.length > 0 && "getSourceFile" in sourceFiles[0]
          ? getLiteralsFromInputs(sourceFiles as readonly IntlSourceInput[])
          : getLiterals(sourceFiles as readonly ts.SourceFile[]);
  const defaultLocales = new Map<string, Set<string>>();
  const hostTimeZone = new HOST_BUILTINS.Intl.DateTimeFormat().resolvedOptions().timeZone;
  const hostIntlCacheKey =
    learned.length === 0 && agreement === undefined
      ? computeHostIntlCacheKey(
          services,
          isNamed,
          isLocaleRead,
          timeZone,
          hostTimeZone,
          words,
          literals,
        )
      : undefined;
  if (hostIntlCacheKey !== undefined) {
    const cachedResult = hostIntlResultCache.get(hostIntlCacheKey);
    if (cachedResult !== undefined) {
      hostIntlResultCache.delete(hostIntlCacheKey);
      hostIntlResultCache.set(hostIntlCacheKey, cachedResult);
      return {
        definitions: cachedResult.definitions.slice(),
        strings: new Set(cachedResult.strings),
        literals:
          literals.tags.size === 0
            ? literals.strings
            : new Set([...literals.strings, ...literals.tags]),
      };
    }
  }
  for (const service of services) {
    const Constructor: LocaleConstructor = Reflect.get(HOST_BUILTINS.Intl, service.name);
    const bags = getBags(service, literals);
    const isResolving = RESOLVING.has(service.name);
    const bagKeys = bags.map(getBagCacheKey);
    const reads = isResolving
      ? bags.map(() => undefined)
      : bags.map((bag, idx) => getCachedRead(service, bag, bagKeys[idx]));
    const seenRequested = new Set<string>();
    const supportedLocales: [string, string[], string | string[] | undefined][] = [];
    for (const locales of getLocaleCandidates(service, literals)) {
      const requested = getCanonical(locales);
      if (requested === undefined) continue;
      // oxlint-disable-next-line tla-ts/no-joined-keys -- a list of any length needs one text, and no locale holds the separator
      const requestedKey = requested.join(",");
      if (seenRequested.has(requestedKey)) continue;
      seenRequested.add(requestedKey);
      // Node can't parse its own canonical form of some tags, such as min-w for min-w-true.
      const parsed = getCanonical(requested) === undefined ? locales : requested;
      if (requested.length > 0) {
        // oxlint-disable-next-line tla-ts/no-joined-keys -- the cache counts its entries, which nested tables would change
        const supportKey = `${service.name}\0${requestedKey}`;
        let isUnsupported = unsupportedLocaleCache.get(supportKey);
        if (isUnsupported === undefined) {
          isUnsupported = ["best fit", "lookup"].every(
            (localeMatcher) =>
              !isAnyLocaleSupported(service.name, requested, localeMatcher, parsed),
          );
          if (unsupportedLocaleCache.size < MAX_SUPPORTED_LOCALE_CACHE) {
            unsupportedLocaleCache.set(supportKey, isUnsupported);
          }
        }
        if (isUnsupported) {
          const u = `<<${requested.map(getUnitsOf).join(", ")}>>`;
          defaultLocales.set(service.name, (defaultLocales.get(service.name) ?? new Set()).add(u));
          continue;
        }
      }
      supportedLocales.push([requestedKey, requested, parsed]);
    }
    const remainingBudget = Math.max(0, MOST_ENTRIES - entries.size);
    const svcCacheKey =
      agreement !== undefined
        ? undefined
        : computeServiceEntriesKey(
            service,
            hostTimeZone,
            words,
            literals,
            bagKeys,
            supportedLocales,
            remainingBudget,
          );
    if (svcCacheKey !== undefined) {
      const cachedSvc = serviceEntriesCache.get(svcCacheKey);
      if (cachedSvc !== undefined) {
        serviceEntriesCache.delete(svcCacheKey);
        serviceEntriesCache.set(svcCacheKey, cachedSvc);
        for (let i = 0; i < cachedSvc.entries.length; i++) {
          entries.set(cachedSvc.entries[i][0], cachedSvc.entries[i][1]);
        }
        continue;
      }
    }
    const svcEntriesMap = svcCacheKey !== undefined ? new Map<string, string>() : undefined;
    const recordEntry = (k: string, v: string) => {
      entries.set(k, v);
      svcEntriesMap?.set(k, v);
    };
    if (service.name === "NumberFormat") {
      for (const text of literals.strings) {
        if (!/^[A-Za-z]{3}$/.test(text)) continue;
        const upper = text.toUpperCase();
        const digits = agreement?.getCurrencyDigits(upper) ?? getCurrencyDigits(upper);
        recordEntry(
          `<<"currencyDigits", ${getUnitsOf(upper)}>>`,
          `[found |-> "digits", digits |-> ${digits}]`,
        );
      }
    }
    const configs = new Map<
      string,
      { object: object; resolvedEntry: string; isAnswering: boolean }
    >();
    for (const [requestedKey, requested, parsed] of supportedLocales) {
      const units = requested.map(getUnitsOf).join(", ");
      for (const [position, bag] of bags.entries()) {
        if (
          !isResolving &&
          (reads[position] === undefined || configs.has(`<<<<${units}>>, ${reads[position]}>>`))
        ) {
          continue;
        }
        // oxlint-disable-next-line tla-ts/no-joined-keys -- the cache drops its oldest entry, which nested tables would change
        const constructKey = `${hostTimeZone}\0${service.name}\0${requestedKey}\0${bagKeys[position]}`;
        let cachedConstruct = constructedServiceCache.get(constructKey);
        if (cachedConstruct === undefined) {
          let object: LocaleInformation | undefined;
          let errorName: string | undefined;
          try {
            object = construct(Constructor, parsed, requested.length === 0, bag, agreement);
          } catch (error) {
            errorName = getErrorName(error);
          }
          if (object === undefined) {
            cachedConstruct = { kind: "error", errorName };
          } else {
            const resolved = { ...object.resolvedOptions() };
            const pairs = Object.entries(resolved).map((entry) => [
              entry[0],
              getJsTlaValue(entry[1]),
            ]);
            const read = pairs.some((pair) => pair[1] === undefined)
              ? undefined
              : isResolving
                ? service.getConfig(bag, resolved)
                : reads[position];
            cachedConstruct = {
              kind: "object",
              object,
              read,
              resolvedEntry:
                read === undefined
                  ? undefined
                  : `[found |-> "options", pairs |-> <<${pairs.map((entry) => `<<${getUnitsOf(String(entry[0]))}, ${entry[1]}>>`).join(", ")}>>]`,
            };
          }
          if (constructedServiceCache.size >= MAX_CONSTRUCTED_SERVICE_CACHE) {
            const oldest = constructedServiceCache.keys().next().value;
            if (oldest !== undefined) constructedServiceCache.delete(oldest);
          }
          constructedServiceCache.set(constructKey, cachedConstruct);
        }
        if (cachedConstruct.kind === "error") {
          if (service.name === "DurationFormat") {
            recordEntry(
              `<<"${service.name}", <<<<${units}>>, ${service.getConfig(bag, {})}>>, "construct", <<>>>>`,
              `[found |-> "error", error |-> "${cachedConstruct.errorName ?? "Error"}"]`,
            );
          }
          continue;
        }
        const read = cachedConstruct.read;
        const resolvedEntry = cachedConstruct.resolvedEntry;
        const object = cachedConstruct.object;
        if (read === undefined || resolvedEntry === undefined || object === undefined) continue;
        const config = `<<<<${units}>>, ${read}>>`;
        if (configs.has(config)) continue;
        configs.set(config, {
          object,
          resolvedEntry,
          isAnswering:
            (service.name !== "DateTimeFormat" || isZoneKnown(hostTimeZone, bag)) &&
            agreement?.isKnown(service.name, requested, bag, "text") !== false,
        });
        if (service.name === "DurationFormat") {
          recordEntry(
            `<<"${service.name}", ${config}, "construct", <<>>>>`,
            `[found |-> "value", value |-> True]`,
          );
        }
        if (agreement?.isKnown(service.name, requested, bag, "options") !== false) {
          recordEntry(`<<"${service.name}", ${config}, "resolvedOptions", <<>>>>`, resolvedEntry);
        }
      }
    }
    const answersByResolved = new Map<string, Map<string, string | undefined> | undefined>();
    for (const [config, { object, resolvedEntry, isAnswering }] of configs) {
      if (entries.size >= MOST_ENTRIES) break;
      if (!isAnswering) continue;
      let answers: Map<string, string | undefined> | undefined;
      if (answersByResolved.has(resolvedEntry)) {
        answers = answersByResolved.get(resolvedEntry);
      } else {
        answers = service.getMethods(object, literals, words, MOST_ENTRIES - entries.size);
        answersByResolved.set(resolvedEntry, answers);
      }
      if (answers === undefined || entries.size + answers.size > MOST_ENTRIES) continue;
      for (const [key, answer] of answers) {
        if (agreement !== undefined && !isMethodKnown(key.split('"')[1], answer)) continue;
        if (answer !== undefined) recordEntry(`<<"${service.name}", ${config}, ${key}>>`, answer);
      }
    }
    if (svcCacheKey !== undefined && svcEntriesMap !== undefined) {
      if (serviceEntriesCache.size >= MAX_SERVICE_ENTRIES_CACHE) {
        const oldest = serviceEntriesCache.keys().next().value;
        if (oldest !== undefined) serviceEntriesCache.delete(oldest);
      }
      serviceEntriesCache.set(svcCacheKey, {
        entries: [...svcEntriesMap.entries()],
      });
    }
  }
  if (words.has("Locale")) {
    for (const [key, answer] of getLocaleEntries(literals, agreement)) entries.set(key, answer);
  }
  for (const method of ["toLocaleLowerCase", "toLocaleUpperCase"]) {
    if (!words.has(method)) continue;
    if (entries.size > MOST_ENTRIES) break;
    const named = getLocaleCandidates({ name: method, callers: [] }, literals);
    const fn = Reflect.get(String.prototype, method);
    const eligibleStrings: string[] = [];
    for (const s of literals.strings) {
      if (s.length <= 200) eligibleStrings.push(s);
    }
    for (const locales of named) {
      if (entries.size > MOST_ENTRIES) break;
      const requested = getCanonical(locales);
      if (requested === undefined || requested.length === 0) continue;
      // oxlint-disable-next-line tla-ts/no-joined-keys -- a list of any length needs one text, and no locale holds the separator
      const reqKey = requested.join(",");
      const reqUnits = requested.map(getCachedUnitsOf).join(", ");
      const keyPrefix = `<<"String", <<<<${reqUnits}>>>>, "${method}", <<`;
      // oxlint-disable-next-line tla-ts/no-joined-keys -- the cache drops its oldest entry, which nested tables would change
      const cacheKey = `${method}\0${reqKey}`;
      let perLocale = stringCaseCache.get(cacheKey);
      if (perLocale === undefined) {
        perLocale = new Map();
        if (stringCaseCache.size >= MAX_STRING_CASE_LOCALE_CACHE) {
          const oldest = stringCaseCache.keys().next().value;
          if (oldest !== undefined) stringCaseCache.delete(oldest);
        }
        stringCaseCache.set(cacheKey, perLocale);
      }
      for (let si = 0; si < eligibleStrings.length; si++) {
        if (entries.size > MOST_ENTRIES) break;
        const text = eligibleStrings[si];
        let answer: string | undefined;
        if (perLocale.has(text)) {
          answer = perLocale.get(text);
        } else {
          answer = getValue(Reflect.apply(fn, text, [locales]));
          if (perLocale.size < 8192) perLocale.set(text, answer);
        }
        if (answer !== undefined && entries.size <= MOST_ENTRIES) {
          entries.set(`${keyPrefix}${getCachedUnitsOf(text)}>>>>`, answer);
        }
      }
    }
  }
  for (const [key, answer] of getDateEntries(literals, words, hostTimeZone, agreement))
    entries.set(key, answer);
  if (words.has("supportedValuesOf")) {
    for (const key of [
      "calendar",
      "collation",
      "currency",
      "numberingSystem",
      "timeZone",
      "unit",
    ]) {
      const answer = getArray(getSupportedValues(key, agreement));
      if (answer !== undefined) {
        entries.set(`<<"Intl", <<>>, "supportedValuesOf", <<${getUnitsOf(key)}>>>>`, answer);
      }
    }
  }
  if (words.has("toLocaleString") && literals.temporals.size > 0) {
    for (const [key, answer] of getTemporalEntries(literals, hostTimeZone, agreement))
      entries.set(key, answer);
  }
  const learnedEntries = new Map(
    learned.map((key) => [
      formatValue(key),
      getIntlAnswer(key, timeZone, agreement) ?? `[found |-> "unknown"]`,
    ]),
  );
  const buildFinalIntlDefs = (
    sharedAndTableDefs: readonly {
      readonly name: string;
      readonly arity: number;
      readonly text: string;
    }[],
    tableNames: readonly string[],
    learnedTableNames: readonly string[],
  ) => {
    const tableKey = defaultLocales.size === 0 ? "key" : "read";
    const defs = sharedAndTableDefs.slice();
    if (defaultLocales.size > 0) {
      defs.push({
        name: "IntlDefaultLocales",
        arity: 0,
        text: `IntlDefaultLocales ==\n  [${[...defaultLocales].map((entry) => `${entry[0]} |-> {${[...entry[1]].join(", ")}}`).join(",\n   ")}]`,
      });
    }
    defs.push({
      name: "HostIntl",
      arity: 1,
      text:
        tableNames.length + learnedTableNames.length === 0
          ? `HostIntl(key) == [found |-> "unknown"]`
          : `HostIntl(key) ==\n  ${defaultLocales.size === 0 ? "" : "LET read == IF Len(key) = 4 /\\ key[1] \\in DOMAIN IntlDefaultLocales /\\ key[2][1] \\in IntlDefaultLocales[key[1]]\n              THEN [key EXCEPT ![2][1] = <<>>]\n              ELSE key\n  IN "}CASE ${[...tableNames.map((name) => `${tableKey} \\in DOMAIN ${name} -> ${name}[${tableKey}]`), ...learnedTableNames.map((name) => `key \\in DOMAIN ${name} -> ${name}[key]`), `OTHER -> [found |-> "unknown"]`].join("\n    [] ")}`,
    });
    return defs;
  };
  const entriesDigest = computeEntriesDigest(entries, learnedEntries);
  const cachedDefs = intlDefinitionsCache.get(entriesDigest);
  if (
    cachedDefs !== undefined &&
    entriesMapEquals(entries, cachedDefs.entries) &&
    entriesMapEquals(learnedEntries, cachedDefs.learnedEntries)
  ) {
    intlDefinitionsCache.delete(entriesDigest);
    intlDefinitionsCache.set(entriesDigest, cachedDefs);
    const definitions = buildFinalIntlDefs(
      cachedDefs.sharedAndTableDefs,
      cachedDefs.tableNames,
      cachedDefs.learnedTableNames,
    );
    if (hostIntlCacheKey !== undefined) {
      if (hostIntlResultCache.size >= MAX_HOST_INTL_RESULT_CACHE) {
        const oldest = hostIntlResultCache.keys().next().value;
        if (oldest !== undefined) hostIntlResultCache.delete(oldest);
      }
      hostIntlResultCache.set(hostIntlCacheKey, {
        definitions: definitions.slice(),
        strings: new Set(cachedDefs.strings),
        literals: new Set([...literals.strings, ...literals.tags]),
      });
    }
    return {
      definitions,
      strings: new Set(cachedDefs.strings),
      literals: new Set([...literals.strings, ...literals.tags]),
    };
  }
  const counts = new Map<string, number>();
  const count = (part: string) => counts.set(part, (counts.get(part) ?? 0) + 1);
  interface TupleMatch {
    readonly start: number;
    readonly end: number;
    readonly text: string;
  }
  const keyMatches = new Map<string, TupleMatch[]>();
  const parseTupleElement = (key: string, pos: number, len: number): number => {
    if (pos >= len) return -1;
    const ch = key.charCodeAt(pos);
    if (ch >= 48 && ch <= 57) {
      let p = pos + 1;
      while (p < len) {
        const dc = key.charCodeAt(p);
        if (dc >= 48 && dc <= 57) p++;
        else break;
      }
      return p;
    }
    if (ch === 45) {
      let p = pos + 1;
      if (p >= len) return -1;
      const first = key.charCodeAt(p);
      if (first < 48 || first > 57) return -1;
      p++;
      while (p < len) {
        const dc = key.charCodeAt(p);
        if (dc >= 48 && dc <= 57) p++;
        else break;
      }
      return p;
    }
    if (ch === 60) {
      if (pos + 1 >= len || key.charCodeAt(pos + 1) !== 60) return -1;
      let p = pos + 2;
      while (p < len) {
        const dc = key.charCodeAt(p);
        if ((dc >= 48 && dc <= 57) || dc === 44 || dc === 32) p++;
        else break;
      }
      if (p + 1 < len && key.charCodeAt(p) === 62 && key.charCodeAt(p + 1) === 62) {
        return p + 2;
      }
      return -1;
    }
    if (ch === 69) {
      return key.startsWith("Empty", pos) ? pos + 5 : -1;
    }
    if (ch === 84) {
      return key.startsWith("TRUE", pos) || key.startsWith("True", pos) ? pos + 4 : -1;
    }
    if (ch === 70) {
      return key.startsWith("FALSE", pos) || key.startsWith("False", pos) ? pos + 5 : -1;
    }
    if (ch === 83) {
      if (!key.startsWith("Str(<<", pos)) return -1;
      let p = pos + 6;
      while (p < len) {
        const dc = key.charCodeAt(p);
        if ((dc >= 48 && dc <= 57) || dc === 44 || dc === 32) p++;
        else break;
      }
      if (
        p + 2 < len &&
        key.charCodeAt(p) === 62 &&
        key.charCodeAt(p + 1) === 62 &&
        key.charCodeAt(p + 2) === 41
      ) {
        return p + 3;
      }
      return -1;
    }
    return -1;
  };
  const findRepeatedTuplesRange = (
    key: string,
    startPos: number,
    endPos: number,
  ): TupleMatch[] | undefined => {
    let found: TupleMatch[] | undefined;
    let i = startPos;
    while (i < endPos) {
      const idx = key.indexOf("<<", i);
      if (idx === -1 || idx >= endPos) break;
      let j = parseTupleElement(key, idx + 2, endPos);
      if (j !== -1) {
        let elemCount = 1;
        let matchedEnd = -1;
        for (;;) {
          if (j + 1 < endPos && key.charCodeAt(j) === 44 && key.charCodeAt(j + 1) === 32) {
            const next = parseTupleElement(key, j + 2, endPos);
            if (next === -1) break;
            elemCount++;
            j = next;
          } else if (j + 1 < endPos && key.charCodeAt(j) === 62 && key.charCodeAt(j + 1) === 62) {
            if (elemCount >= 5) matchedEnd = j + 2;
            break;
          } else {
            break;
          }
        }
        if (matchedEnd !== -1) {
          const item: TupleMatch = {
            start: idx,
            end: matchedEnd,
            text: key.slice(idx, matchedEnd),
          };
          if (found === undefined) found = [item];
          else found.push(item);
          i = matchedEnd;
          continue;
        }
      }
      i = idx + 1;
    }
    return found;
  };
  const keyPrefixSplit = new Map<
    string,
    {
      readonly prefix: string;
      readonly suffixStart: number;
      readonly suffixMatches: GlobalTupleMatch[] | null;
    }
  >();
  const scanEntries = (made: ReadonlyMap<string, string>) => {
    for (const [key, answer] of made) {
      const splitAt = key.lastIndexOf('>>, "');
      if (splitAt !== -1) {
        const prefixLen = splitAt + 2;
        const prefix = key.slice(0, prefixLen);
        let pMatches = globalPrefixTupleCache.get(prefix);
        if (pMatches === undefined) {
          pMatches = findRepeatedTuplesRange(prefix, 0, prefixLen) ?? null;
          if (globalPrefixTupleCache.size >= MAX_GLOBAL_PREFIX_TUPLE_CACHE) {
            const oldest = globalPrefixTupleCache.keys().next().value;
            if (oldest !== undefined) globalPrefixTupleCache.delete(oldest);
          }
          globalPrefixTupleCache.set(prefix, pMatches);
        }
        let sMatches: GlobalTupleMatch[] | null = null;
        const suffixStart = prefixLen + 2;
        if (key.length - suffixStart >= 24) {
          const suffix = key.slice(suffixStart);
          let cachedS = globalSuffixTupleCache.get(suffix);
          if (cachedS === undefined) {
            cachedS = findRepeatedTuplesRange(suffix, 0, suffix.length) ?? null;
            if (globalSuffixTupleCache.size >= MAX_GLOBAL_SUFFIX_TUPLE_CACHE) {
              const oldest = globalSuffixTupleCache.keys().next().value;
              if (oldest !== undefined) globalSuffixTupleCache.delete(oldest);
            }
            globalSuffixTupleCache.set(suffix, cachedS);
          }
          sMatches = cachedS;
        }
        if (pMatches !== null) {
          for (let i = 0; i < pMatches.length; i++) count(pMatches[i].text);
        }
        if (sMatches !== null) {
          for (let i = 0; i < sMatches.length; i++) count(sMatches[i].text);
        }
        if (pMatches !== null || sMatches !== null) {
          keyPrefixSplit.set(key, { prefix, suffixStart, suffixMatches: sMatches });
        }
      } else {
        const m = findRepeatedTuplesRange(key, 0, key.length);
        if (m !== undefined) {
          keyMatches.set(key, m);
          for (let i = 0; i < m.length; i++) count(m[i].text);
        }
      }
      if (answer.length >= SHARED_LENGTH) count(answer);
    }
  };
  scanEntries(entries);
  scanEntries(learnedEntries);
  const parts = new Map<string, string>();
  let partIndex = 0;
  for (const [part, c] of counts) {
    if (c > 1) parts.set(part, `IntlShared${++partIndex}`);
  }
  const replaceMatchesInRange = (
    text: string,
    baseOffset: number,
    endOffset: number,
    m: readonly TupleMatch[],
    matchDelta = 0,
  ): string => {
    let anyShared = false;
    for (let i = 0; i < m.length; i++) {
      if (parts.has(m[i].text)) {
        anyShared = true;
        break;
      }
    }
    if (!anyShared) return text.slice(baseOffset, endOffset);
    let rebuilt = "";
    let pos = baseOffset;
    for (let i = 0; i < m.length; i++) {
      const item = m[i];
      const rep = parts.get(item.text);
      if (rep !== undefined) {
        rebuilt += text.slice(pos, item.start + matchDelta) + rep;
        pos = item.end + matchDelta;
      }
    }
    return pos === baseOffset
      ? text.slice(baseOffset, endOffset)
      : rebuilt + text.slice(pos, endOffset);
  };
  const replacedPrefixCache = new Map<string, string>();
  const getShared = (made: ReadonlyMap<string, string>) => {
    const out: (readonly [string, string])[] = [];
    for (const [key, answer] of made) {
      let nextKey = key;
      const splitInfo = keyPrefixSplit.get(key);
      if (splitInfo !== undefined) {
        const prefix = splitInfo.prefix;
        let repPrefix = replacedPrefixCache.get(prefix);
        if (repPrefix === undefined) {
          const pMatches = globalPrefixTupleCache.get(prefix);
          repPrefix =
            pMatches !== null && pMatches !== undefined
              ? replaceMatchesInRange(prefix, 0, prefix.length, pMatches)
              : prefix;
          replacedPrefixCache.set(prefix, repPrefix);
        }
        const sMatches = splitInfo.suffixMatches;
        if (sMatches !== null) {
          nextKey =
            repPrefix +
            replaceMatchesInRange(key, prefix.length, key.length, sMatches, splitInfo.suffixStart);
        } else if (repPrefix !== prefix) {
          nextKey = repPrefix + key.slice(prefix.length);
        }
      } else {
        const m = keyMatches.get(key);
        if (m !== undefined) {
          nextKey = replaceMatchesInRange(key, 0, key.length, m);
        }
      }
      out.push([nextKey, parts.get(answer) ?? answer] as const);
    }
    return out;
  };
  const getTables = (made: ReadonlyMap<string, string>, name: string) => {
    const shared = getShared(made);
    return Array.from({ length: Math.ceil(shared.length / TABLE_SIZE) }, (_value, index) => ({
      name: `${name}${index + 1}`,
      entries: shared.slice(index * TABLE_SIZE, (index + 1) * TABLE_SIZE),
    }));
  };
  const tables = getTables(entries, "IntlTable");
  const learnedTables = getTables(learnedEntries, "IntlLearned");
  const strings = new Set<string>();
  const seenAnswers = new Set<string>();
  for (const answer of entries.values()) {
    if (seenAnswers.has(answer)) continue;
    seenAnswers.add(answer);
    const extracted = getAnswerStrings(answer);
    for (let i = 0; i < extracted.length; i++) strings.add(extracted[i]);
  }
  const sharedAndTableDefs = [
    ...[...parts].map((entry) => ({
      name: entry[1],
      arity: 0,
      text: `${entry[1]} == ${entry[0]}`,
    })),
    ...[...tables, ...learnedTables].map((table) => ({
      name: table.name,
      arity: 0,
      text: `${table.name} ==\n  ${joinInHalves(
        table.entries.map((entry) => `(${entry[0]} :> ${entry[1]})`),
        (left, right) => `(${left}\n  @@ ${right})`,
      )}`,
    })),
  ];
  const tableNames = tables.map((table) => table.name);
  const learnedTableNames = learnedTables.map((table) => table.name);
  const definitions = buildFinalIntlDefs(sharedAndTableDefs, tableNames, learnedTableNames);
  const result = {
    definitions,
    strings,
    literals: new Set([...literals.strings, ...literals.tags]),
  };
  if (intlDefinitionsCache.size >= MAX_INTL_DEFS_CACHE) {
    const oldest = intlDefinitionsCache.keys().next().value;
    if (oldest !== undefined) intlDefinitionsCache.delete(oldest);
  }
  intlDefinitionsCache.set(entriesDigest, {
    entries: [...entries.entries()],
    learnedEntries: [...learnedEntries.entries()],
    sharedAndTableDefs,
    tableNames,
    learnedTableNames,
    strings,
  });
  if (hostIntlCacheKey !== undefined) {
    if (hostIntlResultCache.size >= MAX_HOST_INTL_RESULT_CACHE) {
      const oldest = hostIntlResultCache.keys().next().value;
      if (oldest !== undefined) hostIntlResultCache.delete(oldest);
    }
    hostIntlResultCache.set(hostIntlCacheKey, {
      definitions: definitions.slice(),
      strings: new Set(strings),
      literals: new Set(result.literals),
    });
  }
  return result;
};
