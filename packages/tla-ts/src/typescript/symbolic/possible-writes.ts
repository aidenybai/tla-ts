const OUTSIDE_NAMES = new Set(["console", "localStorage", "process", "sessionStorage"]);

const PRIMITIVE_NAMES = new Set(["Infinity", "NaN", "undefined"]);

const SHARED_NAMES = new Set(
  [globalThis, Object.prototype]
    .flatMap((holder) => Object.getOwnPropertyNames(holder))
    .filter((name) => !OUTSIDE_NAMES.has(name)),
);

/** Whether a name without a declaration means one of JavaScript's own objects. */
export const isSharedName = (name: string) => SHARED_NAMES.has(name);

const GLOBAL_NAMES = Object.getOwnPropertyNames(globalThis)
  .filter((name) => !PRIMITIVE_NAMES.has(name) && !OUTSIDE_NAMES.has(name))
  .join("|");

const MENTION = new RegExp(
  `(?<![\\w$.#])(?!Symbol\\.[\\w$]+(?![\\w$]|\\s*=[^=]))(?:${GLOBAL_NAMES})(?![\\w$]|(?:\\.(?!getPrototypeOf\\b|constructor\\b|__proto__\\b)[\\w$]+)*\\()(?<!(?<![\\w$.#])(?:extends|instanceof|new|typeof)\\s+[\\w$]+)|__proto__|getPrototypeOf|\\bconstructor\\b(?!\\()`,
);

/** Whether a text names one of JavaScript's own objects outside a call, a check or a class that extends it. */
export const isNamingBuiltin = (text: string) => MENTION.test(text);

export const SPACE = String.raw`(?:\s|/\*(?:[^*]|\*(?!/))*\*/|//[^\n]*\n)*`;

const CLEAR_SPACE = String.raw`(?:[ \t\r\xa0]|(?<!//[^\n]*)\n)*`;

const COMPOUND = String.raw`(?:\*\*|&&|\|\||\?\?|<<|>>>?|[-+*/%&|^])`;

const WRITE = String.raw`(?:${COMPOUND}?=(?![=>])|\+\+|--)`;

const CLEAR_TARGET = String.raw`(?:\.|(?:^|[^\s./\\#\x80-\uffff])${CLEAR_SPACE})(?<![\w$])[\w$]+(?<!(?<![\w$])__proto__) ?`;

const CLEAR_WRITE = new RegExp(String.raw`(?<=${CLEAR_TARGET})${WRITE}`, "g");

const OTHER_WRITE = new RegExp(
  String.raw`(?:=(?![=>])(?<![=!<>]=)|<<=|>>>?=|\+\+|--)(?<!${CLEAR_TARGET}(?:${COMPOUND}?=|\+\+|--))`,
  "g",
);

const DECLARED_VALUE = new RegExp(
  String.raw`=(?![=>])(?<=(?:,|(?<![\w$.])(?:const|let|using|var))${CLEAR_SPACE}(?<![\w$])([\w$]+) ?=)`,
  "g",
);

const OPERATOR_BEFORE = /(?:\*\*|&&|\|\||\?\?|>|[-+*%&|^]|(?<!\*)\/)$/;

const PREFIX_TARGET = new RegExp(
  String.raw`(?:\+\+|--|delete\b(?<![\w$.]delete))${SPACE}(?:(["'\`/])|[\w$]+|[[{]|\((?=\s*[^\s?*+|)]))`,
  "g",
);

const LOOP_TARGET = new RegExp(
  String.raw`(?<![\w$.])for${SPACE}(?:await${SPACE})?\(${SPACE}(?!(?:var|let|const|using)\b)(?:[\w$]+|[[{("'\`/])`,
  "g",
);

const LOOP_WORD = /(?:of|in)\b/y;

const WRITING_CALL = new RegExp(
  String.raw`\b(?:Object|Reflect)(?:${SPACE}\))*${SPACE}\??\.${SPACE}(assign|defineProperties|defineProperty|deleteProperty|freeze|preventExtensions|seal|set|setPrototypeOf)\b(?:${SPACE}\))*${SPACE}(?:\?\.${SPACE})?\(`,
  "g",
);

const NAMED_WRITERS = new Set(["defineProperty", "deleteProperty", "set"]);

const KEY_ARGUMENT = /[^,;(){}[\]"'`/]*,\s*(["'])([^"'\\\n]*)\1\s*[,)]/y;

const CALLED_CODE = new RegExp(String.raw`[)}]${SPACE}(?:\?\.${SPACE})?\((?!\s*\))`, "g");

const SKIPPED = new RegExp(SPACE, "y");

const COMPUTING_PREFIX = new RegExp(
  String.raw`(?:(?:[-+!~]|(?:await|typeof|void)\b)${SPACE})+`,
  "y",
);

const LITERAL =
  /(?:"(?:[^"\\\n]|\\[^])*"|'(?:[^'\\\n]|\\[^])*'|`[^`$\\]*`|\d[\w.]*|(?:null|true|false|undefined)\b)/y;

const PATTERN_NAME = new RegExp(String.raw`(\.${SPACE})?([\w$]+)`, "g");

const DECLARING = /(?:,|(?<![\w$.])(?:const|let|using|var))$/;

const DECLARING_WORD = /(?<![\w$.])(?:const|let|using|var)$/;

const FIRST_MEMBER = /^[^\w$[]*(?:([\w$]+)|\[([^[\]]*)\])/;

const WORD = /[\w$]+/y;

const MEMBER = new RegExp(String.raw`${SPACE}\??\.${SPACE}#?([\w$]+)`, "y");

const UPDATE = /[ \t]*(?:\+\+|--)/y;

const CHOICE = /(?:\?\?(?!=)|\|\|(?!=)|&&(?!=)|[?:]|=(?![=>]))/y;

const COMPUTATION = /(?:[=!]==?|[<>]=|<<|>>>?|\*\*|[-+*/%&|^<>]|(?:instanceof|in)\b)/y;

const TOKEN =
  /"(?:[^"\\\n]|\\[^])*"|'(?:[^'\\\n]|\\[^])*'|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n]*|["'`/()[\]{}]/g;

const PATTERN = /\/(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/y;

const TEMPLATE_PART = /(?:[^`\\$]|\\[^]|\$(?!\{))*(?:`|\$\{)/y;

const CLOSERS = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
]);

const WORDS_BEFORE_VALUE = new Set([
  "case",
  "const",
  "delete",
  "do",
  "else",
  "extends",
  "in",
  "instanceof",
  "let",
  "new",
  "return",
  "throw",
  "typeof",
  "var",
  "void",
]);

const WORDS_OR_NAMES = new Set(["await", "of", "using", "yield"]);

const WORDS_BEFORE_BLOCK = new Set(["catch", "for", "if", "switch", "while", "with"]);

const WORDS_BEFORE_GROUP = new Set([
  "",
  "catch",
  "for",
  "getPrototypeOf",
  "if",
  "switch",
  "while",
  "with",
]);

const FUNCTION_HEAD = new RegExp(
  String.raw`(?:async${SPACE})?function\b(?:${SPACE}\*)?${SPACE}(?:[\w$]+${SPACE})?(?=\()`,
  "y",
);

const CLASS_HEAD = /class\b[^{(]*(?=\{)/y;

const UNFINISHED = /^(?:[[(`=]|\.(?:\P{ASCII}|\\u))/u;

const OTHER_VALUE = /^(?:[[({`/<@#]|\P{ASCII}|\\u)/u;

const CONSTANT_KEY = /^\s*(?:(["'`])([^"'`\\\n$]*)\1|(\d+))\s*$/;

const COMMENT = /\/\*[^]*?\*\/|\/\/[^\n]*\n/g;

const UNCLEAR_WORDS = new Set(["async", "class", "function", "import", "yield"]);

const FRESH_VALUES = new Map<string, object>([
  ["{", {}],
  ["[", []],
  ["/", /a/],
  ['"', new String("")],
  ["'", new String("")],
  ["`", new String("")],
]);

const ANY_FUNCTION = () => undefined;

const isOwn = (key: string) =>
  Object.hasOwn(ANY_FUNCTION, key) ||
  [...FRESH_VALUES.values()].some((value) => Object.hasOwn(value, key));

const TEXT_MEMBER = "charAt";

const findInherited = (key: string, isLast: boolean) => {
  if (/^\d+$/.test(key)) return isLast ? undefined : TEXT_MEMBER;
  if (isOwn(key)) return isLast ? undefined : "constructor";
  return key in ANY_FUNCTION || key in [] || key in /a/ || key in new String("") ? key : undefined;
};

const isWordCharacter = (code: number) =>
  (code >= 97 && code <= 122) ||
  (code >= 65 && code <= 90) ||
  (code >= 48 && code <= 57) ||
  code === 36 ||
  code === 95;

const OTHER_NAME_PART = /[\p{ID_Continue}\p{Join_Control}\p{Surrogate}\s]/u;

const UNCLEAR = -1;

type Operand =
  | { kind: "computed"; end: number }
  | { kind: "fresh"; end: number; value: object }
  | { kind: "name"; end: number; name: string; member: string | undefined; hasMember: boolean };

interface Holder {
  name: string;
  /** The member that the text reads from the name's value, if plain values inherit it. */
  member: string | undefined;
}

export interface PossibleWrites {
  /** Whether the file may write a key on one of JavaScript's own objects. */
  isWriting: (key: string) => boolean;
  /** Whether the file may write any key on one of them. */
  isWritingAny: () => boolean;
}

/** Searches a JavaScript file for writes on JavaScript's own objects without parsing it. Gives undefined if the text doesn't show what the file writes. */
export const findPossibleWrites = (text: string): PossibleWrites | undefined => {
  const keys = new Set<string>();
  const otherSites = new Map<string, number[]>();
  let sites: Map<string, number[]> | undefined;
  const computed: number[] = [];
  const named = new Map<string, number[]>();
  let calls: number[] | undefined;
  const holders: Holder[] = [];
  const seen = new Map<string, Set<string | undefined>>();

  const skip = (pattern: RegExp, position: number) => {
    pattern.lastIndex = position;
    return pattern.test(text) ? pattern.lastIndex : UNCLEAR;
  };

  const skipBack = (end: number) => {
    let position = end;
    while (position > 0) {
      const code = text.charCodeAt(position - 1);
      if (code === 47 && text[position - 2] === "*") {
        position = text.lastIndexOf("/*", position - 3);
        if (position < 0) return UNCLEAR;
        continue;
      }
      if (code === 10) {
        const line = text.slice(text.lastIndexOf("\n", position - 2) + 1, position - 1);
        if (line.includes("//")) return UNCLEAR;
      }
      if (code > 32 && code !== 160) return position;
      position -= 1;
    }
    return position;
  };

  const getWordStart = (end: number) => {
    let start = end;
    while (start > 0 && isWordCharacter(text.charCodeAt(start - 1))) start -= 1;
    const before = start > 0 ? text.charCodeAt(start - 1) : 0;
    const isEscaped = before === 92 && text[start] === "u";
    return isEscaped || (before > 127 && OTHER_NAME_PART.test(text[start - 1])) ? UNCLEAR : start;
  };

  const isAfterDot = (start: number): boolean | undefined => {
    const end = skipBack(start);
    if (end !== UNCLEAR) return text[end - 1] === ".";
    let lineEnd = text.lastIndexOf("\n", start - 1);
    while (lineEnd > 0) {
      const lineStart = text.lastIndexOf("\n", lineEnd - 1) + 1;
      const line = text.slice(lineStart, lineEnd);
      if (!/^\s*(?:\/\/|$)/.test(line)) {
        return /\.\s*(?:\/\/|$)|\*\/|["'`/].*\/\//.test(line) ? undefined : false;
      }
      lineEnd = lineStart - 1;
    }
    return false;
  };

  const isStartingPattern = (position: number) => {
    const end = skipBack(position);
    if (end === UNCLEAR) return undefined;
    const before = text[end - 1];
    if (before === ")" || before === "}") {
      const lineEnd = text.indexOf("\n", position);
      const rest = text.slice(position + 1, lineEnd === -1 ? text.length : lineEnd);
      return rest.includes("/") ? undefined : false;
    }
    if (before === "]") return false;
    if (!isWordCharacter(text.charCodeAt(end - 1))) return true;
    const start = getWordStart(end);
    const word = start === UNCLEAR ? "of" : text.slice(start, end);
    return WORDS_OR_NAMES.has(word) ? undefined : WORDS_BEFORE_VALUE.has(word);
  };

  const skipGroup = (start: number) => {
    const closers: string[] = [];
    TOKEN.lastIndex = start;
    for (let match = TOKEN.exec(text); match !== null; match = TOKEN.exec(text)) {
      const found = match[0];
      if (found.length > 1) continue;
      const closer = CLOSERS.get(found);
      if (closer !== undefined) closers.push(closer);
      else if (found === "/") {
        const isPattern = isStartingPattern(match.index);
        const end = isPattern === true ? skip(PATTERN, match.index) : TOKEN.lastIndex;
        if (isPattern === undefined || end === UNCLEAR) return UNCLEAR;
        TOKEN.lastIndex = end;
      } else if (found === "`" || (found === "}" && closers.at(-1) === "`")) {
        const end = skip(TEMPLATE_PART, TOKEN.lastIndex);
        if (end === UNCLEAR) return UNCLEAR;
        if (text[end - 1] === "`") {
          if (found === "}") closers.pop();
        } else if (found === "`") closers.push("`");
        TOKEN.lastIndex = end;
      } else if (closers.pop() !== found) return UNCLEAR;
      if (closers.length === 0) return TOKEN.lastIndex;
    }
    return UNCLEAR;
  };

  const findOpening = (end: number) => {
    let depth = 0;
    for (let position = end - 1; position >= 0; position -= 1) {
      const character = text[position];
      if (character === ")" || character === "]" || character === "}") depth += 1;
      if (character !== "(" && character !== "[" && character !== "{") continue;
      depth -= 1;
      if (depth > 0) continue;
      const isQuoting = /["'`/]/.test(text.slice(position + 1, end - 1));
      return isQuoting && skipGroup(position) !== end ? UNCLEAR : position;
    }
    return UNCLEAR;
  };

  const skipMembers = (start: number) => {
    let position = start;
    for (;;) {
      const member = skip(MEMBER, position);
      const next = member === UNCLEAR ? skip(SKIPPED, position) : member;
      const isGroup = member === UNCLEAR && (text[next] === "(" || text[next] === "[");
      if (member === UNCLEAR && !isGroup) return position;
      position = isGroup ? skipGroup(next) : member;
      if (position === UNCLEAR) return UNCLEAR;
    }
  };

  const addSite = (held: Map<string, number[]>, name: string, position: number) => {
    const known = held.get(name);
    if (known === undefined) held.set(name, [position]);
    else known.push(position);
  };

  const listSites = (name: string) => {
    if (sites === undefined) {
      sites = new Map(otherSites);
      for (const match of text.matchAll(DECLARED_VALUE)) addSite(sites, match[1], match.index + 1);
    }
    return sites.get(name) ?? [];
  };

  const findInheritedKey = (content: string, isLast: boolean) => {
    const plain = content.replaceAll(/[()]/g, "").trim();
    for (const site of listSites(plain)) {
      if (/["'`]/.test(text[skip(SKIPPED, site)])) return "constructor";
    }
    const constant = CONSTANT_KEY.exec(plain);
    if (constant !== null) return findInherited(constant[2] ?? constant[3], isLast);
    return /^["'`]/.test(plain) ? "constructor" : undefined;
  };

  const findMember = (written: string) => {
    const members = written.replaceAll(COMMENT, "");
    const first = FIRST_MEMBER.exec(members);
    if (first === null) return undefined;
    const isLast = first[0].length === members.length;
    return first[1] === undefined
      ? findInheritedKey(first[2], isLast)
      : findInherited(first[1], isLast);
  };

  const isPrimitive = (name: string, members: string) => {
    let value: unknown = globalThis;
    for (const key of [name, ...members.split(".").slice(1)]) {
      value = Object(value)[key.trim()];
    }
    return typeof value === "number";
  };

  const addHolder = (name: string, member: string | undefined) => {
    if (isSharedName(name)) return false;
    const known = seen.get(name);
    if (known?.has(member)) return true;
    if (known === undefined) seen.set(name, new Set([member]));
    else known.add(member);
    holders.push({ name, member });
    return true;
  };

  const readChain = (start: number): Operand | undefined => {
    const wordEnd = skip(WORD, start);
    const name = text.slice(start, wordEnd);
    if (UNCLEAR_WORDS.has(name) || text.charCodeAt(wordEnd) > 127) return undefined;
    const made = name === "new" ? skip(SKIPPED, wordEnd) : wordEnd;
    const membersStart = name === "new" && text[made] !== "(" ? skip(WORD, made) : made;
    const end = membersStart === UNCLEAR ? UNCLEAR : skipMembers(membersStart);
    if (end === UNCLEAR) return undefined;
    const members = text.slice(membersStart, end);
    if (members.includes("getPrototypeOf")) return undefined;
    if (name === "new" || members.includes("(")) return { kind: "computed", end };
    if (isSharedName(name) && isPrimitive(name, members)) return { kind: "computed", end };
    return { kind: "name", end, name, member: findMember(members), hasMember: end > membersStart };
  };

  const skipCode = (start: number) => {
    const parameters = skip(FUNCTION_HEAD, start);
    if (parameters === UNCLEAR) return skip(CLASS_HEAD, start);
    const end = skipGroup(parameters);
    return end === UNCLEAR ? UNCLEAR : skip(SKIPPED, end);
  };

  const readOperand = (start: number): Operand | undefined => {
    const quoted = skip(LITERAL, start);
    const isPattern = quoted === UNCLEAR && text[start] === "/";
    const literal = isPattern ? skip(PATTERN, start) : quoted;
    const code = literal === UNCLEAR ? skipCode(start) : start;
    const group = code === UNCLEAR ? start : code;
    const isGroup = /[([{`]/.test(text[group] ?? "");
    if (literal === UNCLEAR && !isGroup) {
      return isWordCharacter(text.charCodeAt(start)) ? readChain(start) : undefined;
    }
    const valueEnd = literal === UNCLEAR ? skipGroup(group) : literal;
    const end = valueEnd === UNCLEAR ? UNCLEAR : skipMembers(valueEnd);
    if (end === UNCLEAR) return undefined;
    const members = text.slice(valueEnd, end);
    if (members.includes("getPrototypeOf")) return undefined;
    if (members.includes("(")) return { kind: "computed", end };
    if (text[start] === "(") {
      return text.startsWith("=>", skip(SKIPPED, end)) ? { kind: "computed", end } : undefined;
    }
    const value = FRESH_VALUES.get(text[start]) ?? (literal === UNCLEAR ? ANY_FUNCTION : undefined);
    if (value === undefined) return { kind: "computed", end };
    const member = findMember(members);
    if (member !== undefined && member in value) return undefined;
    return end > valueEnd ? { kind: "computed", end } : { kind: "fresh", end, value };
  };

  const addSide = (operand: Operand, member: string | undefined) => {
    if (operand.kind === "computed") return true;
    if (operand.kind === "fresh") return member === undefined || !(member in operand.value);
    return addHolder(operand.name, operand.hasMember ? operand.member : member);
  };

  const skipValue = (start: number, member: string | undefined) => {
    const openings: number[] = [];
    let isComputed = false;
    let position = skip(SKIPPED, start);
    for (;;) {
      const prefix = skip(COMPUTING_PREFIX, position);
      if (prefix !== UNCLEAR) {
        isComputed = true;
        position = prefix;
      }
      const operand = readOperand(position);
      if (operand === undefined && text[position] === "(") {
        openings.push(position);
        isComputed = false;
        position = skip(SKIPPED, position + 1);
        continue;
      }
      if (operand === undefined) {
        const isCode =
          openings.length > 0 ||
          skip(LITERAL, position) !== UNCLEAR ||
          isWordCharacter(text.charCodeAt(position)) ||
          OTHER_VALUE.test(text.slice(position, position + 2));
        return isCode ? UNCLEAR : position;
      }
      const updated = skip(UPDATE, operand.end);
      isComputed ||= updated !== UNCLEAR;
      position = skip(SKIPPED, Math.max(operand.end, updated));
      if (text.startsWith("=>", position)) {
        if (member !== undefined && member in ANY_FUNCTION && !isComputed) return UNCLEAR;
        position = skip(SKIPPED, position + 2);
        isComputed = false;
        if (text[position] !== "{") continue;
        const end = skipGroup(position);
        if (end === UNCLEAR) return UNCLEAR;
        position = skip(SKIPPED, end);
        isComputed = true;
      }
      while (openings.length > 0 && /[,)]/.test(text[position])) {
        const opening = openings.pop() ?? position;
        const isList = text[position] === ",";
        const end = isList ? skipGroup(opening) : position + 1;
        if (end === UNCLEAR) return UNCLEAR;
        isComputed ||= isList;
        position = skip(SKIPPED, end);
      }
      if (skip(MEMBER, position) !== UNCLEAR) return UNCLEAR;
      const choice = skip(CHOICE, position);
      const computation = choice === UNCLEAR ? skip(COMPUTATION, position) : UNCLEAR;
      const isCondition = choice !== UNCLEAR && text.slice(position, choice) === "?";
      const isSide = !isComputed && computation === UNCLEAR && !isCondition;
      if (isSide && !addSide(operand, member)) return UNCLEAR;
      isComputed = computation !== UNCLEAR;
      const next = isComputed ? computation : choice;
      if (next === UNCLEAR)
        return openings.length > 0 || UNFINISHED.test(text.slice(position, position + 3))
          ? UNCLEAR
          : position;
      position = skip(SKIPPED, next);
    }
  };

  const addPattern = (start: number, end: number): boolean => {
    for (const match of text.slice(start, end).matchAll(PATTERN_NAME)) {
      if (match[2] === "__proto__") return false;
      if (match[1] !== undefined || isSharedName(match[2])) keys.add(match[2]);
    }
    for (let position = start + 1; position < end - 1; position += 1) {
      if (text[position] === "]" && !addTarget(position + 1)) return false;
    }
    return true;
  };

  const addComputed = (opening: number) => {
    let end = opening;
    let member: string | undefined;
    let isLast = true;
    for (;;) {
      end = skipBack(end);
      if (end === UNCLEAR) return false;
      const character = text[end - 1];
      if (character === "]" || character === ")") {
        const start = findOpening(end);
        if (start === UNCLEAR) return false;
        const before = skipBack(start);
        if (before === UNCLEAR) return false;
        const isAfterValue =
          before > 0 &&
          (isWordCharacter(text.charCodeAt(before - 1)) || /[)\]]/.test(text[before - 1]));
        const word = isAfterValue ? text.slice(getWordStart(before), before) : "";
        if (character === ")") {
          if (!isAfterValue) return skipValue(start + 1, member) === end - 1;
          return !(
            WORDS_BEFORE_GROUP.has(word) ||
            WORDS_BEFORE_VALUE.has(word) ||
            WORDS_OR_NAMES.has(word)
          );
        }
        if (!isAfterValue || WORDS_BEFORE_VALUE.has(word)) return false;
        member = findInheritedKey(text.slice(start + 1, end - 1).replaceAll(COMMENT, ""), isLast);
        isLast = false;
        end = start;
        continue;
      }
      const start = getWordStart(end);
      if (start === UNCLEAR || start === end) return false;
      const name = text.slice(start, end);
      const first = text[start - 1] === "#" ? start - 1 : start;
      const isMember = isAfterDot(first);
      if (isMember === undefined) return false;
      const before = isMember ? skipBack(first) : first;
      if (!isMember || text[before - 2] === ".") {
        return name === "this" || name === "super" || addHolder(name, member);
      }
      member = findInherited(name, isLast);
      isLast = false;
      end = text[before - 2] === "?" ? before - 2 : before - 1;
    }
  };

  const isFunctionBody = (opening: number) => {
    const end = skipBack(opening);
    if (end === UNCLEAR) return true;
    if (text[end - 1] !== ")") return false;
    const before = skipBack(findOpening(end));
    const start = getWordStart(before);
    return start === UNCLEAR || !WORDS_BEFORE_BLOCK.has(text.slice(start, before));
  };

  const findCalls = () => {
    const starts: number[] = [];
    for (const match of text.matchAll(CALLED_CODE)) {
      const opening = findOpening(match.index + 1);
      const isCode =
        opening === UNCLEAR ||
        (match[0].startsWith("}")
          ? isFunctionBody(opening)
          : /=>|\bfunction\b/.test(text.slice(opening, match.index)));
      if (isCode) starts.push(match.index + match[0].length - 1);
    }
    return starts;
  };

  const areArgumentsClear = (member: string | undefined) => {
    calls ??= findCalls();
    return calls.every((start) => {
      let position = start;
      while (text[position] === "(" || text[position] === ",") {
        position = skipValue(position + 1, member);
      }
      return position !== UNCLEAR;
    });
  };

  const isClear = (addAll: () => boolean) => {
    holders.length = 0;
    seen.clear();
    if (!addAll()) return false;
    const members = new Set<string | undefined>();
    for (const holder of holders) {
      const isNew = !members.has(holder.member);
      members.add(holder.member);
      if (isNew && !areArgumentsClear(holder.member)) return false;
      for (const site of listSites(holder.name)) {
        if (skipValue(site, holder.member) === UNCLEAR) return false;
      }
    }
    return true;
  };

  const skipTarget = (last: number) => {
    const end = /[[{(]/.test(text[last]) ? skipGroup(last) : last + 1;
    return end === UNCLEAR ? UNCLEAR : skipMembers(end);
  };

  const isAfterDeclaring = (end: number) =>
    DECLARING_WORD.test(text.slice(Math.max(0, end - 6), end));

  const addTarget = (written: number): boolean => {
    let end = skipBack(written);
    while (end !== UNCLEAR && text[end - 1] === ")") end = skipBack(end - 1);
    if (end === UNCLEAR) return false;
    const character = text[end - 1];
    if (character === "}" || character === "]") {
      const opening = findOpening(end);
      if (opening === UNCLEAR) return false;
      const before = skipBack(opening);
      if (before !== UNCLEAR && isAfterDeclaring(before)) return true;
      if (character === "}") return addPattern(opening, end);
      const constant = CONSTANT_KEY.exec(text.slice(opening + 1, end - 1));
      if (before === UNCLEAR) return false;
      const start = getWordStart(before);
      if (start === UNCLEAR) return false;
      const word = text.slice(start, before);
      if (WORDS_OR_NAMES.has(word)) return false;
      const isMember =
        start < before
          ? !WORDS_BEFORE_VALUE.has(word)
          : before > 0 && /[)\]]/.test(text[before - 1]);
      if (!isMember) return addPattern(opening, end);
      const key = constant === null ? "__proto__" : (constant[2] ?? constant[3]);
      if (key === "__proto__") computed.push(opening);
      else addSite(named, key, opening);
      return true;
    }
    const start = getWordStart(end);
    if (start === UNCLEAR) return false;
    if (start === end) return true;
    const name = text.slice(start, end);
    const isMember = isAfterDot(start);
    const before = skipBack(start);
    if (name === "__proto__") {
      if (isMember === true && before !== UNCLEAR) computed.push(before - 1);
      return isMember === true && before !== UNCLEAR;
    }
    if (isMember === false && before !== UNCLEAR && isAfterDeclaring(before)) return true;
    if (isMember === true && before !== UNCLEAR) {
      addSite(named, name, before - 1);
    } else if (isMember !== false || isSharedName(name)) keys.add(name);
    return true;
  };

  const scan = () => {
    for (const match of text.matchAll(OTHER_WRITE)) {
      const isPlain = match[0] === "=";
      const operator = isPlain
        ? OPERATOR_BEFORE.exec(text.slice(Math.max(0, match.index - 2), match.index))
        : null;
      const end = match.index - (operator?.[0].length ?? 0);
      const isAfterBlock = match[0].length === 2 && text[skipBack(end) - 1] === "}";
      if (!isAfterBlock && !addTarget(end)) return false;
      if (operator !== null || !isPlain) continue;
      const nameEnd = skipBack(end);
      const start = nameEnd === UNCLEAR ? UNCLEAR : getWordStart(nameEnd);
      if (start === UNCLEAR) return false;
      const name = text.slice(start, nameEnd);
      const before = skipBack(start);
      const isDeclaring =
        before === UNCLEAR || DECLARING.test(text.slice(Math.max(0, before - 6), before));
      if (isDeclaring) addSite(otherSites, name, match.index + 1);
    }
    for (const match of text.matchAll(PREFIX_TARGET)) {
      const last = match.index + match[0].length - 1;
      if (match[1] === undefined) {
        const end = skipTarget(last);
        if (end === UNCLEAR || !addTarget(end)) return false;
        continue;
      }
      const end = skip(match[1] === "/" ? PATTERN : LITERAL, last);
      if (end !== UNCLEAR && skipMembers(end) !== end) return false;
    }
    for (const match of text.matchAll(LOOP_TARGET)) {
      const end = /["'`/]$/.test(match[0])
        ? UNCLEAR
        : skipTarget(match.index + match[0].length - 1);
      if (end === UNCLEAR) return false;
      const isLoop = skip(LOOP_WORD, skip(SKIPPED, end)) !== UNCLEAR;
      if (isLoop && !addTarget(end)) return false;
    }
    const written: number[] = [];
    for (const match of text.matchAll(WRITING_CALL)) {
      const start = match.index + match[0].length;
      KEY_ARGUMENT.lastIndex = start;
      const key = NAMED_WRITERS.has(match[1]) ? KEY_ARGUMENT.exec(text) : null;
      if (key !== null && key[2] !== "__proto__") keys.add(key[2]);
      else written.push(start);
    }
    const areWrittenClear = () => written.every((start) => skipValue(start, undefined) !== UNCLEAR);
    return isClear(areWrittenClear) && isClear(() => computed.every(addComputed));
  };

  if (!scan()) return undefined;
  const isWritingNamed = (key: string) =>
    keys.has(key) || !isClear(() => (named.get(key) ?? []).every(addComputed));
  return {
    isWriting: (key) => {
      const word = key.replaceAll("$", () => String.raw`\$`);
      const writes = /^[\w$]+$/.test(key)
        ? text.matchAll(new RegExp(String.raw`${word}(?<![\w$]${word}) ?${WRITE}`, "g"))
        : [];
      for (const match of writes) addTarget(match.index + key.length);
      return isWritingNamed(key);
    },
    isWritingAny: () => {
      for (const match of text.matchAll(CLEAR_WRITE)) addTarget(match.index);
      return keys.size > 0 || [...named.keys()].some(isWritingNamed);
    },
  };
};
