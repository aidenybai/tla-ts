import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import {
  ASSUMPTION_CODE,
  CHECK_CONTRACT_CODE,
  CONTRACT_CODE,
  EQUALITY_CODE,
  LOGGING_CODE,
  PROOF_CODE,
  PROOF_CONTRACT_CODE,
  QUANTIFIER_CODE,
  STATE_CODE,
} from "./helper-code";
import { LANGUAGE_MODULES } from "./language";
import { LOWERED_TAG_PREFIX, MET_NAME, MONITOR_NAME, NOTE_NAME } from "./lowered-tags";

const Kind = ts.SyntaxKind;

export type DesugarPurpose = "check" | "prove" | "prove-import";

interface Edit {
  start: number;
  end: number;
  text: string;
}

interface Statement {
  node: ts.Statement;
  call: ts.CallExpression;
  operator: string;
  name: string;
  isExported: boolean;
}

const STATEMENTS = new Set([
  "always",
  "assume",
  "constraint",
  "contract",
  "eventually",
  "exists",
  "fair",
  "forall",
  "init",
  "invariant",
  "leadsTo",
  "loopInvariant",
  "refines",
  "strongFair",
  "symmetric",
  "values",
  "view",
]);

const SEARCH_LIMITS = new Set(["constraint", "view", "symmetric", "values"]);

const HELPERS = new Map([
  ["assume", "$tlaAssume"],
  ["domain", "$tlaDomain"],
  ["eq", "$tlaEq"],
  ["exists", "$tlaExists"],
  ["forall", "$tlaForall"],
]);

const CALL_HELPERS = new Map([
  ["assumes", "$tlaAssumes"],
  ["modifies", "$tlaModifies"],
  ["unchanged", "$tlaUnchanged"],
]);

const ANSWERS = new Set(["eq", "exists", "forall", "modifies", "unchanged"]);

const ASSUMING = new Set(["assume", "contract", "exists", "forall", "loopInvariant"]);

const NEW_ONLY = new Set([
  "assumes",
  "constraint",
  "fair",
  "init",
  "invariant",
  "modifies",
  "refines",
  "strongFair",
  "symmetric",
  "unchanged",
  "values",
  "view",
]);

const getLanguageImport = (statement: ts.Statement) => {
  if (
    !ts.isImportDeclaration(statement) ||
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    !LANGUAGE_MODULES.includes(statement.moduleSpecifier.text)
  ) {
    return undefined;
  }
  const bindings = statement.importClause?.namedBindings;
  return bindings !== undefined && ts.isNamedImports(bindings)
    ? bindings.elements.find((element) => (element.propertyName ?? element.name).text === "TLA")
    : undefined;
};

const isPackageUse = (statement: ts.Statement) => {
  if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) return false;
  const specifier = statement.moduleSpecifier;
  if (
    specifier === undefined ||
    !ts.isStringLiteral(specifier) ||
    !LANGUAGE_MODULES.includes(specifier.text)
  ) {
    return false;
  }
  const clause = ts.isImportDeclaration(statement) ? statement.importClause : statement;
  const bindings = ts.isImportDeclaration(statement)
    ? statement.importClause?.namedBindings
    : statement.exportClause;
  const elements: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[] =
    bindings !== undefined && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
      ? bindings.elements
      : [];
  const isTypeOnly =
    clause?.isTypeOnly === true ||
    (elements.length > 0 && elements.every((element) => element.isTypeOnly));
  return !isTypeOnly;
};

const getOperator = (node: ts.Node, languageName: string) =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === languageName
    ? node.expression.name.text
    : undefined;

const skipParentheses = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) ? skipParentheses(node.expression) : node;

const isDiscarded = (node: ts.Node): boolean =>
  ts.isExpressionStatement(node.parent) ||
  ((ts.isParenthesizedExpression(node.parent) ||
    ts.isPrefixUnaryExpression(node.parent) ||
    ts.isVoidExpression(node.parent) ||
    (ts.isBinaryExpression(node.parent) &&
      node.parent.operatorToken.kind !== ts.SyntaxKind.EqualsToken)) &&
    isDiscarded(node.parent));

const getCallback = (node: ts.Expression | undefined) => {
  const callback = node === undefined ? undefined : skipParentheses(node);
  return callback !== undefined &&
    (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))
    ? callback
    : undefined;
};

const isObjectCallback = (node: ts.Expression | undefined) => {
  const parameters = getCallback(node)?.parameters;
  return parameters?.length === 1 && ts.isObjectBindingPattern(parameters[0].name);
};

const parse = (source: string, fileName: string) =>
  ts.createSourceFile(fileName, source, ts.ScriptTarget.ESNext, true);

/** Whether a file imports TLA from tla. */
export const hasLanguageImport = (source: string, fileName: string) =>
  /\bTLA\b/.test(source) &&
  parse(source, fileName).statements.some(
    (statement) => getLanguageImport(statement) !== undefined,
  );

/** Whether a file states its laws and contracts in TypeScript that runs, rather than in formulas over a state. */
export const isRunnableLanguageFile = (source: string, fileName: string) => {
  if (!/\bTLA\b/.test(source)) return false;
  const file = parse(source, fileName);
  const languageName = file.statements
    .map(getLanguageImport)
    .find((element) => element !== undefined)?.name.text;
  if (languageName === undefined) return false;
  let hasNew = false;
  let hasOld = false;
  const visit = (node: ts.Node): void => {
    const isMember =
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === languageName;
    if (isMember) {
      const operator = node.name.text;
      const call = ts.isCallExpression(node.parent) ? node.parent : undefined;
      if (operator === "contract" || operator === "loopInvariant") {
        if (isObjectCallback(call?.arguments[1])) hasNew = true;
        else hasOld = true;
      } else if (NEW_ONLY.has(operator)) hasNew = true;
      else if (
        operator === "assume" &&
        call !== undefined &&
        ts.isExpressionStatement(call.parent) &&
        ts.isSourceFile(call.parent.parent) &&
        getCallback(call.arguments[0]) === undefined
      )
        hasOld = true;
      else if (!STATEMENTS.has(operator) && !HELPERS.has(operator)) hasOld = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return hasNew || !hasOld;
};

const isLiteral = (node: ts.Expression): boolean =>
  ts.isStringLiteral(node) ||
  ts.isNumericLiteral(node) ||
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  node.kind === ts.SyntaxKind.NullKeyword ||
  (ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand));

const resolveAlias = (node: ts.TypeNode | undefined) => {
  if (node === undefined || !ts.isTypeReferenceNode(node)) return node;
  const name = node.getText();
  return (
    node
      .getSourceFile()
      .statements.filter(ts.isTypeAliasDeclaration)
      .find((alias) => alias.name.text === name)?.type ?? node
  );
};

const isLiteralTypeNode = (node: ts.TypeNode): boolean =>
  ts.isLiteralTypeNode(node) ||
  node.kind === ts.SyntaxKind.BooleanKeyword ||
  (ts.isParenthesizedTypeNode(node) && isLiteralTypeNode(node.type)) ||
  (ts.isUnionTypeNode(node) && node.types.every(isLiteralTypeNode));

const listLiteralTexts = (node: ts.TypeNode): string[] =>
  ts.isUnionTypeNode(node)
    ? node.types.flatMap(listLiteralTexts)
    : ts.isParenthesizedTypeNode(node)
      ? listLiteralTexts(node.type)
      : node.kind === ts.SyntaxKind.BooleanKeyword
        ? ["true", "false"]
        : [node.getText()];

const isEntityName = (node: ts.Expression): boolean =>
  ts.isIdentifier(node) || (ts.isPropertyAccessExpression(node) && isEntityName(node.expression));

const listOwnLoops = (node: ts.Node): ts.IterationStatement[] => {
  const loops: ts.IterationStatement[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isFunctionLike(child)) return;
    if (ts.isIterationStatement(child, false)) loops.push(child);
    ts.forEachChild(child, visit);
  };
  ts.forEachChild(node, visit);
  return loops;
};

const listNames = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) =>
        ts.isBindingElement(element) ? listNames(element.name) : [],
      );

const isSettledOperand = (node: ts.Expression) =>
  ts.isLiteralExpression(node) ||
  ts.isTypeOfExpression(node) ||
  [Kind.NullKeyword, Kind.TrueKeyword, Kind.FalseKeyword].includes(node.kind) ||
  (ts.isIdentifier(node) && node.text === "undefined");

const isIdentityTest = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) &&
  [Kind.EqualsEqualsEqualsToken, Kind.ExclamationEqualsEqualsToken].includes(
    node.operatorToken.kind,
  ) &&
  !isSettledOperand(node.left) &&
  !isSettledOperand(node.right);

const listDeclaredNames = (node: ts.Node): string[] => {
  const names = ts.isVariableDeclaration(node) ? listNames(node.name) : [];
  ts.forEachChild(node, (child) => {
    names.push(...listDeclaredNames(child));
  });
  return names;
};

const listLoopNames = (loop: ts.IterationStatement, owner: ts.Node) => {
  const names = new Set<string>();
  const addList = (list: ts.VariableDeclarationList) => {
    for (const declaration of list.declarations) {
      for (const name of listNames(declaration.name)) names.add(name);
    }
  };
  if (
    ts.isForStatement(loop) &&
    loop.initializer &&
    ts.isVariableDeclarationList(loop.initializer)
  ) {
    addList(loop.initializer);
  }
  for (let node: ts.Node = loop; node !== owner; node = node.parent) {
    const parent = node.parent;
    if (
      ts.isForStatement(parent) &&
      parent.initializer &&
      ts.isVariableDeclarationList(parent.initializer)
    ) {
      addList(parent.initializer);
    }
    if (!ts.isBlock(parent)) continue;
    for (const statement of parent.statements) {
      if (statement.pos >= node.pos) break;
      if (ts.isVariableStatement(statement)) addList(statement.declarationList);
    }
  }
  return [...names];
};

const quoteInTag = (text: string) =>
  JSON.stringify(text).replaceAll("*/", "*\\/").replaceAll("@", "\\u0040");

const hasSpread = (call: ts.CallExpression) => call.arguments.some(ts.isSpreadElement);

/** Lowers a file's TLA statements to exported functions that the checker and the prover read, and leaves every line where it is. */
export const desugar = (source: string, fileName: string, purpose: DesugarPurpose): string => {
  if (!/\bTLA\b/.test(source)) return source;
  const mode = purpose === "check" ? "check" : "prove";
  const file = parse(source, fileName);
  const languageImport = file.statements.find((statement) => getLanguageImport(statement));
  const element = languageImport && getLanguageImport(languageImport);
  if (fileName.endsWith(".tla.ts") && element && !isRunnableLanguageFile(source, fileName)) {
    return source;
  }
  const packageUse = file.statements.find(
    (statement) => statement !== languageImport && isPackageUse(statement),
  );
  if (packageUse !== undefined) {
    throw new TlaTypeScriptError(
      'tla-ts can\'t check a file that runs the tla package: write import { TLA } from "tla", and import nothing else from it but types',
      packageUse,
    );
  }
  if (languageImport === undefined || element === undefined) return source;
  const languageName = element.name.text;
  const edits: Edit[] = [];
  const tail: string[] = [];
  const targets: string[] = [];
  const used = new Set<string>();
  let isInSpec = false;
  const names = new Set<string>();
  const collectNames = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) names.add(node.text);
    ts.forEachChild(node, collectNames);
  };
  collectNames(file);

  const getFreshName = (base: string) => {
    let name = base;
    for (let count = 2; names.has(name); count++) name = `${base}_${count}`;
    names.add(name);
    return name;
  };
  const getLine = (node: ts.Node) =>
    file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const replace = (start: number, end: number, text: string) => {
    const breaks = source.slice(start, end).match(/\n/g)?.length ?? 0;
    const known = text.match(/\n/g)?.length ?? 0;
    edits.push({ start, end, text: `${text}${"\n".repeat(Math.max(0, breaks - known))}` });
  };
  const getTag = (name: string, text = "") =>
    `/** @${LOWERED_TAG_PREFIX}${name}${text === "" ? "" : ` ${text}`} */`;
  // HACK: TypeScript drops a JSDoc comment that starts on the line where the code before it ends.
  const getBreak = (position: number) =>
    source.slice(source.lastIndexOf("\n", position - 1) + 1, position).trim() === "" ? "" : "\n";
  const addTag = (node: ts.Node, name: string) => {
    const doc = ts.getJSDocCommentsAndTags(node).findLast(ts.isJSDoc);
    const start = doc === undefined ? node.getStart(file) : doc.end - 2;
    const text =
      doc === undefined ? `${getBreak(start)}${getTag(name)} ` : ` @${LOWERED_TAG_PREFIX}${name} `;
    edits.push({ start, end: start, text });
  };

  const classes = new Map(
    file.statements.flatMap((statement) =>
      ts.isClassDeclaration(statement) && statement.name !== undefined
        ? [[statement.name.text, statement] as const]
        : [],
    ),
  );
  const isExportedStatement = (statement: ts.Statement) =>
    ts.canHaveModifiers(statement) &&
    ts
      .getModifiers(statement)
      ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true;

  const listRethrows = (clause: ts.CatchClause): Edit[] => {
    const binding = clause.variableDeclaration;
    const open = clause.block.getStart(file);
    const caught =
      binding !== undefined && ts.isIdentifier(binding.name) ? binding.name.text : "$tlaCaught";
    const pattern =
      binding === undefined || ts.isIdentifier(binding.name)
        ? ""
        : ` const ${binding.getText(file)} = ${caught};`;
    return [
      ...(binding === undefined ? [{ start: open, end: open, text: `(${caught}) ` }] : []),
      ...(pattern === ""
        ? []
        : [
            {
              start: getPresent(binding).getStart(file),
              end: getPresent(binding).end,
              text: caught,
            },
          ]),
      {
        start: open + 1,
        end: open + 1,
        text: ` if (${caught} === Symbol.for("tla-ts:unmet")) throw ${caught};${pattern}`,
      },
    ];
  };

  const lower = (node: ts.Node): string => {
    const inner: Edit[] = [];
    const visit = (child: ts.Node): void => {
      const operator = getOperator(child, languageName);
      if (mode === "check" && isInSpec && isIdentityTest(child)) {
        const isSame = child.operatorToken.kind === Kind.EqualsEqualsEqualsToken;
        inner.push({
          start: child.getStart(file),
          end: child.end,
          text: `${isSame ? "" : "!"}$tlaIsSame(${lower(child.left)}, ${lower(child.right)})`,
        });
        return;
      }
      if (operator === undefined || !ts.isCallExpression(child)) {
        if (mode === "check" && ts.isCatchClause(child) && isAssuming(file)) {
          inner.push(...listRethrows(child));
        }
        if (
          ts.isPropertyAccessExpression(child) &&
          ts.isIdentifier(child.expression) &&
          child.expression.text === languageName
        ) {
          throw new TlaTypeScriptError(`tla-ts can't use TLA.${child.name.text} as a value`, child);
        }
        ts.forEachChild(child, visit);
        return;
      }
      const text = lowerCall(child, operator);
      inner.push({ start: child.getStart(file), end: child.end, text });
    };
    visit(node);
    return applyEdits(source.slice(node.getStart(file), node.end), inner, node.getStart(file));
  };

  const lowerSet = (node: ts.Expression) => {
    const operator = getOperator(node, languageName);
    if (operator === "values" && ts.isCallExpression(node)) {
      return `[${node.arguments.map(lower).join(", ")}]`;
    }
    return `[...${lower(node)}]`;
  };

  const isAssuming = (node: ts.Node) =>
    findCalls(node, "assume", true).length > 0 ||
    findCalls(node, "assumes", true).some((call) => call.arguments.length > 1);

  const wrapMet = (name: string, holds: string) =>
    `${MET_NAME}(${JSON.stringify(`${fileName.replace(/^.*[\\/]/, "")}:${name}`)}, ${holds})`;

  const isRequired = (node: ts.Node): boolean => {
    const parent = node.parent;
    if (ts.isParenthesizedExpression(parent)) return isRequired(parent);
    if (ts.isConditionalExpression(parent)) return parent.condition !== node && isRequired(parent);
    if (ts.isBinaryExpression(parent)) {
      const kind = parent.operatorToken.kind;
      return (
        (kind === Kind.AmpersandAmpersandToken || kind === Kind.BarBarToken) && isRequired(parent)
      );
    }
    return ts.isArrowFunction(parent) || ts.isReturnStatement(parent);
  };

  const lowerQuantifier = (call: ts.CallExpression, operator: string, lawName?: string) => {
    const holds = getPresent(call.arguments.at(-1));
    const callback = getCallback(holds);
    const sets = call.arguments.slice(0, -1);
    if (callback === undefined) {
      throw new TlaTypeScriptError(`Give TLA.${operator} a function as its last argument`, call);
    }
    const count = callback.parameters.length;
    if (sets.length > 1 && sets.length !== count) {
      throw new TlaTypeScriptError(
        `TLA.${operator} takes one set for all of its parameters, or one for each`,
        call,
      );
    }
    used.add("quantifier");
    const isTyped =
      callback.parameters.every((parameter) => parameter.type !== undefined) &&
      (sets.length === 0 ||
        (count > 0 && sets.every((set) => getOperator(set, languageName) === "values")));
    const isLaw = lawName !== undefined && operator === "forall";
    const isListable =
      sets.length > 0 ||
      callback.parameters.every((parameter) => {
        const type = resolveAlias(parameter.type);
        return type !== undefined && isLiteralTypeNode(type);
      });
    if (
      mode === "prove" &&
      operator === "forall" &&
      isTyped &&
      (isLaw || isRequired(call) || !isListable)
    ) {
      const typed = `$tlaForallTyped(${lower(holds)})`;
      return isLaw ? typed : `$tlaAssuming(() => ${typed})`;
    }
    const listed =
      sets.length > 0
        ? Array.from({ length: Math.max(count, 1) }, (_value, index) =>
            lowerSet(sets.length === 1 ? sets[0] : sets[index]),
          )
        : callback.parameters.map((parameter) => {
            const type = resolveAlias(parameter.type);
            if (type !== undefined && isLiteralTypeNode(type)) {
              return `[${listLiteralTexts(type).join(", ")}]`;
            }
            throw new TlaTypeScriptError(
              `Give TLA.${operator} the values to try, as TLA.values(…), before the function: tla-ts can't list every ${parameter.type?.getText() ?? "value"}`,
              parameter,
            );
          });
    const helper = getPresent(HELPERS.get(operator));
    if (!isLaw || !isAssuming(callback)) {
      return `${helper}([${listed.join(", ")}], ${lower(holds)})`;
    }
    const met = `(...values${mode === "check" ? "" : ": any[]"}) => ${wrapMet(lawName, `(${lower(holds)})(...values)`)}`;
    const law = `${helper}([${listed.join(", ")}], ${met})`;
    return mode === "check" ? law : `$tlaLaw(() => ${law})`;
  };

  const lowerCells = (call: ts.CallExpression) => {
    const body = getCallback(call.arguments[0])?.body;
    const list = body === undefined || ts.isBlock(body) ? undefined : skipParentheses(body);
    if (list === undefined || !ts.isArrayLiteralExpression(list)) {
      throw new TlaTypeScriptError(
        "Give TLA.modifies a function that lists what may change, as () => [balance, self.items]",
        call,
      );
    }
    if (mode === "prove") return `() => [${listCells(list).join(", ")}]`;
    const cells = list.elements.map((innerElement) => {
      if (ts.isIdentifier(innerElement)) return { name: innerElement.text };
      if (ts.isPropertyAccessExpression(innerElement)) {
        return {
          cell: `[${lower(innerElement.expression)}, ${JSON.stringify(innerElement.name.text)}]`,
        };
      }
      if (ts.isElementAccessExpression(innerElement)) {
        return {
          cell: `[${lower(innerElement.expression)}, ${lower(innerElement.argumentExpression)}]`,
        };
      }
      throw new TlaTypeScriptError(
        "TLA.modifies lists variables and properties only",
        innerElement,
      );
    });
    const objects = cells.flatMap((cell) => (cell.cell === undefined ? [] : [cell.cell]));
    const variables = cells.flatMap((cell) => (cell.name === undefined ? [] : [cell.name]));
    return `() => [[${objects.join(", ")}], [${variables.join(", ")}]], ${JSON.stringify(variables)}`;
  };

  const listCells = (list: ts.ArrayLiteralExpression) =>
    list.elements.map((innerElement) => {
      if (ts.isIdentifier(innerElement)) return `[() => ${innerElement.text}]`;
      if (ts.isPropertyAccessExpression(innerElement)) {
        return `[() => ${lower(innerElement)}, ${lower(innerElement.expression)}, ${JSON.stringify(innerElement.name.text)}]`;
      }
      if (ts.isElementAccessExpression(innerElement)) {
        return `[() => ${lower(innerElement)}, ${lower(innerElement.expression)}, ${lower(innerElement.argumentExpression)}]`;
      }
      throw new TlaTypeScriptError(
        "TLA.modifies lists variables and properties only",
        innerElement,
      );
    });

  const findCalls = (node: ts.Node, name: string, isNested: boolean): ts.CallExpression[] => {
    const operator = getOperator(node, languageName);
    if (operator === name && ts.isCallExpression(node)) return [node];
    if (operator === "assumes" && !isNested) return [];
    const found: ts.CallExpression[] = [];
    ts.forEachChild(node, (child) => {
      found.push(...findCalls(child, name, isNested));
    });
    return found;
  };

  const getPattern = (callback: ts.ArrowFunction | ts.FunctionExpression) => {
    const parameter = callback.parameters[0];
    return parameter === undefined
      ? "_context"
      : source.slice(parameter.name.pos, parameter.name.end).trim();
  };

  const lowerFrame = (node: ts.Expression, contextType: string) => {
    const callback = getCallback(node);
    if (callback === undefined) return "undefined";
    const lists = findCalls(callback.body, "modifies", false).flatMap((call) => {
      const body = getCallback(call.arguments[0])?.body;
      const list = body === undefined || ts.isBlock(body) ? undefined : skipParentheses(body);
      return list !== undefined && ts.isArrayLiteralExpression(list) ? [list] : [];
    });
    const locals = new Set(listDeclaredNames(callback.body));
    const isLocal = (inner: ts.Node): boolean =>
      ts.isIdentifier(inner) ? locals.has(inner.text) : ts.forEachChild(inner, isLocal) === true;
    const cells = lists.map(listCells);
    return cells.length === 0 || lists.some(isLocal)
      ? "undefined"
      : `((${getPattern(callback)}${contextType}) => [${cells.flat().join(", ")}])`;
  };

  const lowerCall = (call: ts.CallExpression, operator: string): string => {
    if (ANSWERS.has(operator) && isDiscarded(call)) {
      throw new TlaTypeScriptError(
        `TLA.${operator} returns whether its claim holds, and nothing reads the answer here: return it, or join it to the returned condition with &&`,
        call,
      );
    }
    if (operator === "forall" || operator === "exists") return lowerQuantifier(call, operator);
    if (operator === "values") return `[${call.arguments.map(lower).join(", ")}]`;
    const helper = HELPERS.get(operator);
    if (operator === "assume" && mode === "prove") {
      used.add("assume");
      return `$tlaAssume(${call.arguments.map(lower).join(", ")}, ${JSON.stringify((getCallback(call.arguments[0])?.body ?? call.arguments[0])?.getText(file).replace(/\s+/g, " ") ?? "")})`;
    }
    if (helper !== undefined) {
      used.add(operator === "assume" ? "assume" : "equality");
      return `${helper}(${call.arguments.map(lower).join(", ")})`;
    }
    const callHelper = CALL_HELPERS.get(operator);
    if (callHelper !== undefined) {
      used.add("contract");
      if (operator === "modifies") return `${callHelper}($tlaCall, ${lowerCells(call)})`;
      if (operator === "unchanged") {
        return `(${call.arguments.map((read) => `${callHelper}($tlaCall, ${lower(read)})`).join(" && ") || "true"})`;
      }
      const spec = call.arguments[1];
      const target = lower(call.arguments[0]);
      if (spec === undefined) return `${callHelper}($tlaCall, ${target})`;
      const subject = skipParentheses(call.arguments[0]);
      const type = getContextType(
        isEntityName(subject) ? subject.getText(file) : undefined,
        undefined,
      );
      if (mode === "check") return `${callHelper}($tlaCall, ${target}, ${lowerSpec(spec, type)})`;
      const text = `each call of ${subject.getText(file)} satisfies ${(getCallback(spec)?.body ?? spec).getText(file).replace(/\s+/g, " ")}`;
      return `${callHelper}($tlaCall, ${target}, ${lowerSpec(spec, type)}, ${lowerFrame(spec, type)}, ${JSON.stringify(text)})`;
    }
    throw new TlaTypeScriptError(
      STATEMENTS.has(operator)
        ? `Write TLA.${operator} as a statement at the top level of the file`
        : `tla-ts can't use TLA.${operator} in a file that states its contracts in TypeScript`,
      call,
    );
  };

  const getContextType = (subject: string | undefined, receiver: string | undefined) =>
    mode === "check"
      ? ""
      : `: { this: ${receiver ?? "any"}; args: ${subject === undefined ? "any" : `Parameters<typeof ${subject}>`}; pre: <Value>(read: () => Value) => Value; post: <Value>(read: () => Value) => Value; exit: any; locals: any }`;

  const lowerSpec = (node: ts.Expression, contextType: string) => {
    const callback = getCallback(node);
    const parameter = callback?.parameters[0];
    if (callback === undefined || (parameter !== undefined && callback.parameters.length !== 1)) {
      throw new TlaTypeScriptError(
        "Write the contract as a function of one object: ({ this: self, args, pre, post, exit }) => …",
        node,
      );
    }
    const wasInSpec = isInSpec;
    isInSpec = true;
    const body = lowerBody(callback);
    isInSpec = wasInSpec;
    return `((${getPattern(callback)}${contextType}, $tlaCall${mode === "check" ? "" : ": any"}) => ${body})`;
  };

  const lowerBody = (callback: ts.ArrowFunction | ts.FunctionExpression) => {
    const text = lower(callback.body);
    return ts.isBlock(callback.body) ? text : `(${text})`;
  };

  const getStatement = (node: ts.Statement): Statement | undefined => {
    const declaration =
      ts.isVariableStatement(node) && node.declarationList.declarations.length === 1
        ? node.declarationList.declarations[0]
        : undefined;
    const expression = ts.isExpressionStatement(node)
      ? node.expression
      : declaration !== undefined && ts.isIdentifier(declaration.name)
        ? declaration.initializer
        : undefined;
    const call = expression === undefined ? undefined : skipParentheses(expression);
    const operator = call === undefined ? undefined : getOperator(call, languageName);
    if (call === undefined || operator === undefined || !ts.isCallExpression(call))
      return undefined;
    if (!STATEMENTS.has(operator)) return undefined;
    const isNamed = declaration !== undefined && ts.isIdentifier(declaration.name);
    return {
      node,
      call,
      operator,
      name: isNamed
        ? declaration.name.getText(file)
        : getFreshName(`${operator}At${getLine(node)}`),
      isExported: isExportedStatement(node),
    };
  };

  const getPredicate = (node: ts.Expression | undefined, call: ts.CallExpression) => {
    if (node === undefined) throw new TlaTypeScriptError("Give the function to check", call);
    return lower(node);
  };

  const rejectAssumption = (statement: Statement) => {
    const visit = (node: ts.Node): void => {
      const operator = getOperator(node, languageName);
      if (operator === "forall" || operator === "exists") return;
      if (operator === "assume") {
        throw new TlaTypeScriptError(
          `TLA.${statement.operator} can't assume anything: put TLA.assume in a contract, in TLA.forall or in TLA.exists`,
          node,
        );
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(statement.call, visit);
  };

  const define = (statement: Statement, tag: string, value: string) =>
    replace(
      statement.node.getStart(file),
      statement.node.end,
      `${getBreak(statement.node.getStart(file))}${getTag(tag)} export const ${statement.name} = ${value};`,
    );

  const getParameterType = (parameter: ts.ParameterDeclaration, set: string | undefined) => {
    if (parameter.type !== undefined) return parameter.type.getText(file);
    if (set === undefined) {
      throw new TlaTypeScriptError(
        "Give each parameter of the function a type, or the values to try",
        parameter,
      );
    }
    const name = getFreshName("$tlaListed");
    tail.push(`function ${name}() { return ${set}; }`);
    return `ReturnType<typeof ${name}>[number]`;
  };

  const lowerLaw = (statement: Statement) => {
    const call = statement.call;
    const callback = getCallback(call.arguments.at(-1));
    const sets = call.arguments.slice(0, -1);
    const isListed = sets.every(
      (set) =>
        getOperator(set, languageName) === "values" && ts.isCallExpression(set) && !hasSpread(set),
    );
    if (
      callback === undefined ||
      statement.operator === "exists" ||
      (sets.length > 0 && !isListed) ||
      (sets.length > 0 && callback.parameters.length === 0) ||
      (sets.length > 1 && sets.length !== callback.parameters.length)
    ) {
      define(
        statement,
        "law",
        `(): boolean => ${lowerQuantifier(call, statement.operator, statement.name)}`,
      );
      return;
    }
    used.add("assume");
    const parameters = callback.parameters.map((parameter, index) => {
      const set = sets.length === 1 ? sets[0] : sets[index];
      const values =
        set !== undefined && ts.isCallExpression(set)
          ? [...set.arguments].map(skipParentheses)
          : undefined;
      const name = ts.isIdentifier(parameter.name) ? parameter.name.text : `argument${index + 1}`;
      if (values === undefined || mode === "prove") {
        const type = getParameterType(
          parameter,
          values === undefined ? undefined : `[${values.map(lower).join(", ")}]`,
        );
        return { declared: `${name}: ${type}`, passed: name };
      }
      if (values.every(isLiteral)) {
        return {
          declared: `${name}: ${values.map((value) => value.getText(file)).join(" | ") || "never"}`,
          passed: name,
        };
      }
      const list = getFreshName("$tlaListed");
      tail.push(`function ${list}() { return [${values.map(lower).join(", ")}]; }`);
      return {
        declared: `${name}: ${values.map((_value, position) => position).join(" | ")}`,
        passed: `${list}()[${name}]`,
      };
    });
    const pattern = callback.parameters
      .map((parameter) => source.slice(parameter.name.pos, parameter.name.end).trim())
      .join(", ");
    const applied = `((${pattern}) => ${lowerBody(callback)})(${parameters.map((parameter) => parameter.passed).join(", ")})`;
    define(
      statement,
      "law",
      `(${parameters.map((parameter) => parameter.declared).join(", ")}): boolean => ${mode === "prove" ? `${applied} === true` : `$tlaAssuming(() => ${isAssuming(callback) ? wrapMet(statement.name, applied) : applied})`}`,
    );
  };

  const fairActions = new Map(
    file.statements.flatMap((node) => {
      const call = ts.isExpressionStatement(node) ? skipParentheses(node.expression) : undefined;
      const operator = call === undefined ? undefined : getOperator(call, languageName);
      return call !== undefined &&
        ts.isCallExpression(call) &&
        (operator === "fair" || operator === "strongFair")
        ? call.arguments.map((action) => [skipParentheses(action).getText(file), operator] as const)
        : [];
    }),
  );

  const lowerContract = (statement: Statement) => {
    const call = statement.call;
    const subject = call.arguments[0];
    const spec = call.arguments[1];
    if (subject === undefined || spec === undefined) {
      throw new TlaTypeScriptError("TLA.contract takes a function and its contract", call);
    }
    used.add("contract");
    const target = skipParentheses(subject);
    const method =
      ts.isPropertyAccessExpression(target) &&
      ts.isPropertyAccessExpression(target.expression) &&
      target.expression.name.text === "prototype" &&
      ts.isIdentifier(target.expression.expression)
        ? { owner: target.expression.expression.text, name: target.name.text }
        : undefined;
    const isNamed = ts.isVariableStatement(statement.node);
    const base = method === undefined ? target.getText(file) : `${method.owner}_${method.name}`;
    const contractName = getFreshName(
      `${isNamed ? statement.name : /^[\w$]+$/.test(base) ? base : `contractAt${getLine(statement.node)}`}Contract`,
    );
    const subjectName = isNamed ? statement.name : getFreshName("$tlaSubject");
    const isEntity = isEntityName(target);
    const subjectText = isEntity ? target.getText(file) : subjectName;
    const contextType = getContextType(subjectText, method?.owner);
    const loweredSpec = lowerSpec(spec, contextType);
    const lowered =
      mode === "check" && isAssuming(spec)
        ? `((context, call) => ${wrapMet(contractName, `${loweredSpec}(context, call)`)})`
        : loweredSpec;
    if (method !== undefined && mode === "check") {
      const owner = classes.get(method.owner);
      if (owner !== undefined && !isExportedName(owner, method.owner) && !isMade(method.owner)) {
        throw new TlaTypeScriptError(
          `Nothing makes a ${method.owner}, so no call would check this contract: export the class, and tla-ts calls its methods`,
          call,
        );
      }
      replace(
        statement.node.getStart(file),
        statement.node.end,
        `${target.getText(file)} = ${MONITOR_NAME}(${JSON.stringify(contractName)}, ${target.getText(file)}, ${lowered});`,
      );
      return;
    }
    const type = isEntity ? target.getText(file) : subjectName;
    const receiver = method === undefined ? "" : `self: ${method.owner}, `;
    const fairness = isNamed ? fairActions.get(statement.name) : undefined;
    const declared = `${fairness === undefined ? "" : `\n${getTag(fairness)} `}${isExportedStatement(statement.node) && isNamed ? "export " : ""}const ${subjectName} = ${isEntity && method !== undefined ? target.getText(file) : lower(subject)};`;
    replace(
      statement.node.getStart(file),
      statement.node.end,
      `${getBreak(statement.node.getStart(file))}${getTag("contract", method === undefined ? "" : "receiver")} export const ${contractName} = (${receiver}...args: Parameters<typeof ${type}>): boolean => $tlaContract(${subjectText}, ${method === undefined ? "undefined" : "self"}, args, ${lowered}); ${isNamed ? declared : isEntity ? "" : `const ${subjectName} = ${lower(subject)};`}${purpose === "prove" ? ` $tlaDefine(${subjectText}, ${lowered}, ${findCalls(spec, "assumes", true).length > 0 ? "undefined" : lowerFrame(spec, contextType)}, ${JSON.stringify(base.replace(/\W+/g, "_"))}, () => ${subjectText});` : ""}`,
    );
  };

  const isExportedName = (node: ts.Node, name: string) =>
    (ts.isClassDeclaration(node) &&
      node.modifiers?.some((modifier) => modifier.kind === Kind.ExportKeyword) === true) ||
    file.statements.some(
      (statement) =>
        ts.isExportDeclaration(statement) &&
        statement.exportClause !== undefined &&
        ts.isNamedExports(statement.exportClause) &&
        statement.exportClause.elements.some(
          (specifier) => (specifier.propertyName ?? specifier.name).text === name,
        ),
    );

  const isMade = (name: string) => {
    const visit = (node: ts.Node): boolean =>
      ((ts.isNewExpression(node) || ts.isExpressionWithTypeArguments(node)) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === name) ||
      ts.forEachChild(node, visit) === true;
    return visit(file);
  };

  const getMethodPath = (node: ts.Expression) =>
    ts.isPropertyAccessExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "prototype"
      ? { owner: node.expression.expression.getText(file), name: node.name.text }
      : undefined;

  const findMember = (node: ts.Expression) => {
    const path = getMethodPath(node);
    for (const member of (path && classes.get(path.owner)?.members) ?? []) {
      if (member.name?.getText(file) === path?.name) return member;
    }
    return undefined;
  };

  const lowerFairness = (statement: Statement) => {
    for (const action of statement.call.arguments) {
      const target = skipParentheses(action);
      const name = ts.isIdentifier(target) ? target.text : undefined;
      const declaration = file.statements.find(
        (candidate) =>
          (ts.isFunctionDeclaration(candidate) && candidate.name?.text === name) ||
          (ts.isVariableStatement(candidate) &&
            candidate.declarationList.declarations.some(
              (declared) => ts.isIdentifier(declared.name) && declared.name.text === name,
            )),
      );
      const node = declaration ?? findMember(target);
      if (node === undefined) {
        throw new TlaTypeScriptError(
          `TLA.${statement.operator} takes the actions that this file declares`,
          action,
        );
      }
      const isContract =
        ts.isVariableStatement(node) && getStatement(node)?.operator === "contract";
      if (!isContract) addTag(node, statement.operator);
    }
    replace(statement.node.getStart(file), statement.node.end, "");
  };

  const lowerConstraint = (statement: Statement) => {
    const callback = getCallback(statement.call.arguments[0]);
    const parameter = callback?.parameters[0];
    const type = parameter?.type?.getText(file);
    const owner = type === undefined ? undefined : classes.get(type);
    const predicate = getPredicate(statement.call.arguments[0], statement.call);
    if (owner !== undefined) {
      const open = getPresent(owner.members.at(0) ?? owner.getLastToken(file)).getFullStart();
      const line = source.indexOf("\n", open);
      const start = line !== -1 && source.slice(open, line).trim() === "" ? line + 1 : open;
      edits.push({
        start,
        end: start,
        text: `${getBreak(start)}${getTag("constraint")} ${statement.name}(): boolean { return (${predicate})(this); }`,
      });
      replace(statement.node.getStart(file), statement.node.end, "");
      return;
    }
    define(statement, parameter === undefined ? "constraint" : "actionConstraint", predicate);
  };

  const lowerTemporal = (statement: Statement) => {
    const outer = statement.operator;
    const argument = statement.call.arguments[0];
    const nested = argument === undefined ? undefined : getOperator(argument, languageName);
    if (nested !== undefined && ts.isCallExpression(argument)) {
      const isPaired =
        (outer === "always" && nested === "eventually") ||
        (outer === "eventually" && nested === "always");
      if (!isPaired) {
        throw new TlaTypeScriptError(`tla-ts can't check TLA.${outer} of TLA.${nested}`, argument);
      }
      define(
        statement,
        outer === "always" ? "alwaysEventually" : "eventuallyAlways",
        getPredicate(argument.arguments[0], argument),
      );
      return;
    }
    const isStep = outer === "always" && getCallback(argument)?.parameters.length === 1;
    const isInvariant = outer === "always" && !isStep;
    define(statement, isInvariant ? "invariant" : outer, getPredicate(argument, statement.call));
  };

  const loopCounts = new Map<ts.Node, number>();
  const bareLoops = new Set<string>();

  const findFunction = (node: ts.Expression) => {
    const target = skipParentheses(node);
    if (ts.isIdentifier(target)) {
      for (const statement of file.statements) {
        if (ts.isFunctionDeclaration(statement) && statement.name?.text === target.text)
          return statement;
        if (!ts.isVariableStatement(statement)) continue;
        for (const declaration of statement.declarationList.declarations) {
          if (declaration.name.getText(file) === target.text)
            return getCallback(declaration.initializer);
        }
      }
      return undefined;
    }
    const member = findMember(target);
    return member !== undefined && ts.isMethodDeclaration(member) ? member : undefined;
  };

  const lowerLoopCheck = (subject: ts.Expression, spec: ts.Expression) => {
    const owner = findFunction(subject);
    const body = owner?.body;
    const name = subject.getText(file);
    if (owner === undefined || body === undefined || !ts.isBlock(body)) {
      return `${NOTE_NAME}(${JSON.stringify(`tla-ts checks no TLA.loopInvariant of ${name}, whose code isn't in this file: tla tlapm proves it`)});`;
    }
    const index = loopCounts.get(owner) ?? 0;
    const loop = listOwnLoops(body).at(index);
    if (loop === undefined || ts.isForOfStatement(loop) || ts.isForInStatement(loop)) {
      throw new TlaTypeScriptError(
        loop === undefined
          ? `${name} has ${index} loops, and TLA.loopInvariant gives one more than that`
          : "TLA.loopInvariant takes a loop with an index or a condition, not a for…of or for…in",
        subject,
      );
    }
    loopCounts.set(owner, index + 1);
    if (index === 0) {
      const args = owner.parameters.map((parameter) =>
        ts.isIdentifier(parameter.name)
          ? `${parameter.dotDotDotToken === undefined ? "" : "..."}${parameter.name.text}`
          : "undefined",
      );
      const start = body.getStart(file) + 1;
      edits.push({
        start,
        end: start,
        text: ` const $tlaStart = [$tlaMark(), [${args.join(", ")}]];`,
      });
    }
    const specName = getFreshName("$tlaLoopSpec");
    tail.push(
      `function ${specName}(context, call) { return ${lowerSpec(spec, "")}(context, call); }`,
    );
    const contract = file.statements
      .map(getStatement)
      .find(
        (statement) =>
          statement?.operator === "contract" &&
          statement.call.arguments.length === 2 &&
          isAssuming(statement.call.arguments[1]) &&
          findFunction(statement.call.arguments[0]) === owner,
      );
    const contractName = contract === undefined ? undefined : getFreshName("$tlaLoopContract");
    if (contract !== undefined) {
      tail.push(
        `function ${contractName}(context, call) { return ${lowerSpec(contract.call.arguments[1], "")}(context, call); }`,
      );
    }
    const locals = [
      ...new Set([
        ...owner.parameters.flatMap((parameter) => listNames(parameter.name)),
        ...listLoopNames(loop, body.parent),
      ]),
    ];
    const turn = `$tlaTurn(${JSON.stringify(name)}, $tlaStart, ${ts.isArrowFunction(owner) ? "undefined" : "this"}, { ${locals.join(", ")} }, ${specName}, ${contractName})`;
    if (ts.isDoStatement(loop)) {
      const start = loop.statement.getStart(file);
      edits.push({ start, end: start, text: `{ ${turn}; ` });
      edits.push({ start: loop.statement.end, end: loop.statement.end, text: " }" });
      return "";
    }
    const condition = ts.isWhileStatement(loop)
      ? loop.expression
      : ts.isForStatement(loop)
        ? loop.condition
        : undefined;
    if (condition !== undefined) {
      const start = condition.getStart(file);
      edits.push({ start, end: start, text: `(${turn}, (` });
      edits.push({ start: condition.end, end: condition.end, text: "))" });
      return "";
    }
    const separator = getPresent(
      loop.getChildren(file).find((child) => child.kind === Kind.SemicolonToken),
    ).end;
    edits.push({ start: separator, end: separator, text: ` (${turn}, true)` });
    return "";
  };

  const lowerBareLoop = (loop: Statement, subject: ts.Expression) => {
    const name = subject.getText(file);
    const owner = file.statements.find(
      (statement) =>
        (ts.isFunctionDeclaration(statement) && statement.name?.text === name) ||
        (ts.isVariableStatement(statement) &&
          statement.declarationList.declarations.some(
            (declaration) => declaration.name.getText(file) === name,
          )),
    );
    const hasContract = file.statements.some((node) => {
      const statement = getStatement(node);
      return (
        statement?.operator === "contract" &&
        (statement.name === name || statement.call.arguments[0]?.getText(file) === name)
      );
    });
    if (owner === undefined || hasContract || bareLoops.has(name)) return "";
    if (!isExportedStatement(owner) && !isExportedName(owner, name)) return "";
    bareLoops.add(name);
    return `${getBreak(loop.node.getStart(file))}${getTag("contract")} export const ${getFreshName(`${name}Loops`)} = (...args: Parameters<typeof ${name}>): boolean => $tlaContract(${name}, undefined, args, () => true); `;
  };

  const lowerSymmetric = (statement: Statement) => {
    for (const type of statement.call.typeArguments ?? []) {
      const alias = file.statements.find(
        (candidate) =>
          ts.isTypeAliasDeclaration(candidate) && candidate.name.text === type.getText(file),
      );
      if (alias === undefined) {
        throw new TlaTypeScriptError("TLA.symmetric takes a type that this file declares", type);
      }
      addTag(alias, "symmetric");
    }
    replace(statement.node.getStart(file), statement.node.end, "");
  };

  const lowerStatement = (statement: Statement) => {
    const node = statement.node;
    const call = statement.call;
    const operator = statement.operator;
    if (!ASSUMING.has(operator)) rejectAssumption(statement);
    if (mode === "prove" && SEARCH_LIMITS.has(operator)) {
      const isCallable =
        ts.isVariableStatement(node) && (operator === "constraint" || operator === "view");
      replace(
        node.getStart(file),
        node.end,
        isCallable ? `const ${statement.name} = ${getPredicate(call.arguments[0], call)};` : "",
      );
      return;
    }
    if (operator === "forall" || operator === "exists") lowerLaw(statement);
    else if (operator === "contract") lowerContract(statement);
    else if (operator === "fair" || operator === "strongFair") lowerFairness(statement);
    else if (operator === "constraint") lowerConstraint(statement);
    else if (operator === "always" || operator === "eventually") lowerTemporal(statement);
    else if (operator === "symmetric") lowerSymmetric(statement);
    else if (operator === "leadsTo") {
      const target = getFreshName(`${statement.name}Target`);
      targets.push(
        `\n${mode === "check" ? `${getTag("target")} export ` : ""}const ${target} = ${getPredicate(call.arguments[1], call)};`,
      );
      define(statement, `leadsTo ${target}`, getPredicate(call.arguments[0], call));
    } else if (operator === "refines") {
      const path = call.arguments[0];
      const spec = call.arguments.length === 3 ? call.arguments[1] : undefined;
      if (
        path === undefined ||
        !ts.isStringLiteral(path) ||
        (spec !== undefined && !ts.isStringLiteral(spec))
      ) {
        throw new TlaTypeScriptError(
          'TLA.refines takes the path of a specification and what its variables are, as TLA.refines("./Bank.tla", () => ({ balance }))',
          call,
        );
      }
      define(
        statement,
        `refines ${path.text}${spec === undefined ? "" : ` ${spec.text}`}`,
        getPredicate(call.arguments.at(-1), call),
      );
    } else if (operator === "assume") {
      const formula = getPresent(call.arguments[0]);
      const callback = getCallback(formula);
      used.add("assume");
      define(
        statement,
        `assume ${quoteInTag((callback?.body ?? formula).getText(file).replace(/\s+/g, " "))}`,
        callback === undefined
          ? `(): boolean => { const held: unknown = ${lower(formula)}; return (typeof held === "function" ? held() : held) === true; }`
          : lower(callback),
      );
    } else if (operator === "loopInvariant") {
      const subject = call.arguments[0];
      const spec = call.arguments[1];
      if (subject === undefined || spec === undefined) {
        throw new TlaTypeScriptError("TLA.loopInvariant takes a function and its invariant", call);
      }
      used.add("contract");
      replace(
        statement.node.getStart(file),
        statement.node.end,
        mode === "prove"
          ? `${lowerBareLoop(statement, subject)}$tlaLoop(${subject.getText(file)}, ${lowerSpec(spec, getContextType(isEntityName(subject) ? subject.getText(file) : undefined, undefined))});`
          : lowerLoopCheck(subject, spec),
      );
    } else if (operator === "values") {
      throw new TlaTypeScriptError(
        "Pass TLA.values to TLA.forall or TLA.exists as the values to try",
        call,
      );
    } else define(statement, operator, getPredicate(call.arguments[0], call));
  };

  const isOwnExport = (node: ts.Statement) => {
    if (ts.isExportDeclaration(node)) return !node.isTypeOnly;
    if (ts.isExportAssignment(node)) return true;
    if (!isExportedStatement(node)) return false;
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return false;
    const operator = getStatement(node)?.operator;
    return operator === undefined || operator === "contract";
  };

  const listImportedNames = (node: ts.Statement) => {
    const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
    const bindings = clause?.namedBindings;
    const defaults = clause?.name === undefined ? [] : [clause.name.text];
    if (bindings === undefined) return defaults;
    return ts.isNamespaceImport(bindings)
      ? [...defaults, bindings.name.text]
      : [...defaults, ...bindings.elements.map((specifier) => specifier.name.text)];
  };

  const exportImportedActions = () => {
    const imported = new Set(file.statements.flatMap(listImportedNames));
    const subjects = new Set<string>();
    const owners = new Set<string>();
    for (const node of file.statements) {
      const statement = getStatement(node);
      const subject = statement?.operator === "contract" ? statement.call.arguments[0] : undefined;
      const target = subject === undefined ? undefined : skipParentheses(subject);
      if (target === undefined || !isEntityName(target)) continue;
      const owner = getMethodPath(target)?.owner;
      if (owner !== undefined && imported.has(owner)) owners.add(owner);
      const text = target.getText(file);
      if (owner === undefined && imported.has(text.split(".")[0])) subjects.add(text);
    }
    if (owners.size > 0) tail.push(`export { ${[...owners].join(", ")} };`);
    for (const subject of subjects) {
      const name = getFreshName(getPresent(subject.split(".").at(-1)));
      const result = `ReturnType<typeof ${subject}>`;
      tail.push(
        mode === "prove"
          ? `${getTag("action")} const ${name} = ${subject};`
          : `const ${name} = (...args: Parameters<typeof ${subject}>) => ${subject}(...args) as [${result}] extends [boolean] ? void : ${result};`,
        `export { ${name}${subject.includes(".") ? "" : ` as ${subject}`} };`,
      );
    }
  };

  replace(languageImport.getStart(file), languageImport.end, "");
  for (const node of file.statements) {
    if (node === languageImport) continue;
    const statement = getStatement(node);
    if (statement !== undefined) {
      lowerStatement(statement);
      continue;
    }
    const visit = (child: ts.Node): void => {
      if (
        ts.isVariableDeclaration(child) &&
        child.initializer !== undefined &&
        ts.isIdentifier(child.initializer) &&
        child.initializer.text === languageName
      ) {
        throw new TlaTypeScriptError(
          "tla-ts can't use TLA as a value: call its functions as TLA.forall(…)",
          child,
        );
      }
      const operator = getOperator(child, languageName);
      if (operator !== undefined && ts.isCallExpression(child)) {
        replace(child.getStart(file), child.end, lowerCall(child, operator));
        return;
      }
      ts.forEachChild(child, visit);
    };
    visit(node);
  }
  if (!file.statements.some(isOwnExport)) exportImportedActions();
  if (used.has("contract")) for (const name of ["equality", "assume"]) used.add(name);
  const helpers = [
    ...(used.size > 0 ? [STATE_CODE] : []),
    ...(used.has("quantifier") ? [QUANTIFIER_CODE] : []),
    ...(used.has("equality") ? [EQUALITY_CODE] : []),
    ...(used.has("contract")
      ? [
          CONTRACT_CODE,
          ...(mode === "check" ? [CHECK_CONTRACT_CODE, LOGGING_CODE] : [PROOF_CONTRACT_CODE]),
        ]
      : []),
    ...(used.size > 0 ? [mode === "check" ? ASSUMPTION_CODE : PROOF_CODE] : []),
  ];
  return `${applyEdits(source, edits, 0)}\n${[...tail, ...helpers].join("\n").replaceAll("\n", " ")}${targets.join("")}`;
};

const applyEdits = (text: string, edits: readonly Edit[], offset: number) => {
  let result = "";
  let position = 0;
  for (const edit of edits.toSorted(
    (left, right) => left.start - right.start || left.end - right.end,
  )) {
    result += `${text.slice(position, edit.start - offset)}${edit.text}`;
    position = edit.end - offset;
  }
  return `${result}${text.slice(position)}`;
};
