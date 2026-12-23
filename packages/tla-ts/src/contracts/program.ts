import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import { createNames, type Names } from "../typescript/names";

const LANGUAGE_MODULE = "tla-ts";

type FunctionNode = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;

export interface StateVariable {
  symbol: ts.Symbol;
  name: string;
  type: ts.Type;
  node: ts.VariableDeclaration;
  initial: ts.Expression;
  isGhost: boolean;
}

export interface ModuleFunction {
  symbol: ts.Symbol;
  name: string;
  node: FunctionNode;
  isExported: boolean;
  isWriting: boolean;
}

export interface SpecFormula {
  symbol: ts.Symbol;
  name: string;
  node: ts.ArrowFunction;
  body: ts.Expression;
}

export interface Contract {
  subject: ModuleFunction;
  formula: SpecFormula;
  loops: readonly SpecFormula[];
}

export interface Fairness {
  operator: "WF" | "SF";
  contract: Contract;
}

export interface ContractModule {
  checker: ts.TypeChecker;
  languageFile: ts.SourceFile;
  specFile: ts.SourceFile;
  subjectFile: ts.SourceFile;
  sourceFiles: readonly ts.SourceFile[];
  variables: readonly StateVariable[];
  functions: ReadonlyMap<ts.Symbol, ModuleFunction>;
  formulas: ReadonlyMap<ts.Symbol, SpecFormula>;
  init: SpecFormula | undefined;
  contracts: ReadonlyMap<ts.Symbol, Contract>;
  invariants: readonly SpecFormula[];
  fairness: readonly Fairness[];
  liveness: readonly SpecFormula[];
  isMutatingObjects: boolean;
  createLocalNames: () => Names;
}

export const skipWrappers = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  (ts.isAsExpression(node) && ts.isConstTypeReference(node.type))
    ? skipWrappers(node.expression)
    : node;

export const getValueSymbol = (checker: ts.TypeChecker, node: ts.Node) => {
  const symbol = ts.isShorthandPropertyAssignment(node.parent)
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node);
  return symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
    ? checker.getAliasedSymbol(symbol)
    : symbol;
};

export const isAssignment = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) &&
  node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
  node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

export const isUpdate = (
  node: ts.Node,
): node is ts.PrefixUnaryExpression | ts.PostfixUnaryExpression =>
  (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
  (node.operator === ts.SyntaxKind.PlusPlusToken ||
    node.operator === ts.SyntaxKind.MinusMinusToken);

interface PushCall extends ts.CallExpression {
  expression: ts.PropertyAccessExpression;
}

export const isPush = (node: ts.Node): node is PushCall =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === "push";

const getWrittenTarget = (node: ts.Node) => {
  if (isAssignment(node)) return node.left;
  if (isUpdate(node)) return node.operand;
  if (ts.isDeleteExpression(node)) return node.expression;
  return isPush(node) ? node.expression.expression : undefined;
};

const getRootIdentifier = (node: ts.Expression): ts.Identifier | undefined => {
  const inner = skipWrappers(node);
  if (ts.isIdentifier(inner)) return inner;
  return ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner)
    ? getRootIdentifier(inner.expression)
    : undefined;
};

const getFunctionNode = (node: ts.Expression | undefined) =>
  node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
    ? node
    : undefined;

const getProperties = (node: ts.Expression) => {
  if (!ts.isObjectLiteralExpression(node)) {
    throw new TlaTypeScriptError("Write this part of the contract as an object literal", node);
  }
  return node.properties.map((property) => {
    if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name)) {
      throw new TlaTypeScriptError("Write each entry of the contract as name: value", property);
    }
    return { name: property.name, value: property.initializer };
  });
};

const getElements = (node: ts.Expression | undefined) => {
  if (node === undefined) return [];
  if (!ts.isArrayLiteralExpression(node)) {
    throw new TlaTypeScriptError("Write this part of the contract as an array literal", node);
  }
  return [...node.elements];
};

export const loadPrograms = (specPath: string, languagePath: string) => {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    paths: { [LANGUAGE_MODULE]: [languagePath] },
  };
  const program = ts.createProgram([specPath], options);
  const specFile = program.getSourceFile(specPath);
  const languageFile = program.getSourceFile(languagePath);
  if (specFile === undefined) throw new TlaTypeScriptError(`Can't read ${specPath}`);
  if (languageFile === undefined) {
    throw new TlaTypeScriptError(`Import prove from "${LANGUAGE_MODULE}"`, specFile);
  }
  const problem = ts
    .getPreEmitDiagnostics(program)
    .find((diagnostic) => diagnostic.code !== 2839 || diagnostic.file !== specFile);
  if (problem !== undefined) {
    const position =
      problem.file === undefined || problem.start === undefined
        ? undefined
        : problem.file.getLineAndCharacterOfPosition(problem.start);
    throw new TlaTypeScriptError(
      `${position === undefined ? "" : `${problem.file?.fileName}:${position.line + 1}:${position.character + 1} `}TS${problem.code}: ${ts.flattenDiagnosticMessageText(problem.messageText, "\n")}`,
    );
  }
  return { program, specFile, languageFile };
};

const readSubject = (subjectFile: ts.SourceFile, checker: ts.TypeChecker) => {
  const exported = new Set(
    checker
      .getExportsOfModule(getPresent(checker.getSymbolAtLocation(subjectFile)))
      .map((symbol) =>
        (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol),
      ),
  );
  const getSymbol = (node: ts.Node) => getPresent(getValueSymbol(checker, node));
  const functions = new Map<ts.Symbol, Omit<ModuleFunction, "isWriting">>();
  const values: ts.VariableDeclaration[] = [];
  const addFunction = (name: ts.Identifier, node: FunctionNode) => {
    const symbol = getSymbol(name);
    functions.set(symbol, { symbol, name: name.text, node, isExported: exported.has(symbol) });
  };
  for (const statement of subjectFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      if (statement.body !== undefined) addFunction(statement.name, statement);
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) {
          throw new TlaTypeScriptError(
            "tla-ts reads a module's variables as one name with an initial value each",
            declaration,
          );
        }
        const node = getFunctionNode(declaration.initializer);
        if (node === undefined) values.push(declaration);
        else addFunction(declaration.name, node);
      }
      continue;
    }
    if (
      !ts.isImportDeclaration(statement) &&
      !ts.isExportDeclaration(statement) &&
      !ts.isTypeAliasDeclaration(statement) &&
      !ts.isInterfaceDeclaration(statement) &&
      !ts.isClassDeclaration(statement) &&
      !ts.isEmptyStatement(statement)
    ) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a module that runs statements when it loads",
        statement,
      );
    }
  }
  const written = new Set<ts.Symbol>();
  const writers = new Map<ts.Symbol, Set<ts.Symbol>>();
  const callers = new Map<ts.Symbol, Set<ts.Symbol>>();
  let isMutatingObjects = false;
  for (const [symbol, moduleFunction] of functions) {
    const writes = new Set<ts.Symbol>();
    const callees = new Set<ts.Symbol>();
    const visit = (node: ts.Node) => {
      const target = getWrittenTarget(node);
      const root = target === undefined ? undefined : getRootIdentifier(target);
      if (root !== undefined) {
        const rootSymbol = getSymbol(root);
        writes.add(rootSymbol);
        written.add(rootSymbol);
      }
      if (target !== undefined && (ts.isCallExpression(node) || root !== skipWrappers(target))) {
        isMutatingObjects = true;
      }
      if (ts.isIdentifier(node)) {
        const used = getValueSymbol(checker, node);
        if (used !== undefined && functions.has(used)) callees.add(used);
      }
      ts.forEachChild(node, visit);
    };
    if (moduleFunction.node.body !== undefined) visit(moduleFunction.node.body);
    writers.set(symbol, writes);
    callers.set(symbol, callees);
  }
  for (const [symbol, moduleFunction] of functions) {
    if (written.has(symbol)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a call of ${moduleFunction.name}, which the module assigns again`,
        moduleFunction.node,
      );
    }
  }
  const state = values.filter(
    (declaration) =>
      (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) === 0 ||
      written.has(getSymbol(declaration.name)),
  );
  const stateSymbols = new Set(state.map((declaration) => getSymbol(declaration.name)));
  for (const declaration of state) {
    if (!exported.has(getSymbol(declaration.name))) {
      throw new TlaTypeScriptError(
        `Export ${declaration.name.getText()}: it is state, and a contract can only describe the state that the module exports`,
        declaration,
      );
    }
  }
  const isWriting = (symbol: ts.Symbol, seen: Set<ts.Symbol>): boolean => {
    if (seen.has(symbol)) return false;
    seen.add(symbol);
    return (
      [...getPresent(writers.get(symbol))].some((target) => stateSymbols.has(target)) ||
      [...getPresent(callers.get(symbol))].some((callee) => isWriting(callee, seen))
    );
  };
  return {
    state,
    isMutatingObjects,
    functions: new Map(
      Array.from(functions.values(), (moduleFunction) => [
        moduleFunction.symbol,
        { ...moduleFunction, isWriting: isWriting(moduleFunction.symbol, new Set()) },
      ]),
    ),
  };
};

export const readContractModule = (specPath: string, languagePath: string): ContractModule => {
  const loaded = loadPrograms(specPath, languagePath);
  const checker = loaded.program.getTypeChecker();
  const specFile = loaded.specFile;
  const languageFile = loaded.languageFile;
  const isLanguageCall = (node: ts.Node, name: string): node is ts.CallExpression =>
    ts.isCallExpression(node) &&
    getValueSymbol(checker, node.expression)?.name === name &&
    getValueSymbol(checker, node.expression)?.valueDeclaration?.getSourceFile() === languageFile;
  const proofs = specFile.statements.flatMap((statement) =>
    ts.isExpressionStatement(statement) && isLanguageCall(statement.expression, "prove")
      ? [statement.expression]
      : [],
  );
  if (proofs.length !== 1) {
    throw new TlaTypeScriptError("Call prove() once, at the top level", proofs[1] ?? specFile);
  }
  const [subjectNode, contractNode] = proofs[0].arguments;
  const subjectFile = getValueSymbol(checker, subjectNode)?.declarations?.[0];
  if (subjectFile === undefined || !ts.isSourceFile(subjectFile)) {
    throw new TlaTypeScriptError(
      'Pass prove() a module: import * as counter from "./counter"',
      subjectNode,
    );
  }
  const subject = readSubject(subjectFile, checker);
  const formulas = new Map<ts.Symbol, SpecFormula>();
  const ghosts: StateVariable[] = [];
  const takenNames = new Set(["completion", "result", "called", "outcome", "reply"]);
  for (const declaration of subject.state) takenNames.add(declaration.name.getText());
  for (const statement of specFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) takenNames.add(declaration.name.text);
    }
  }
  const moduleNames = createNames(
    new Set(["TypeOK", "Inv", "Invariance", "SpecInit", "contractCall", "contractDepth"]),
  );
  const getModuleName = (name: string) => (name === "Init" ? name : moduleNames.getFresh(name));
  const variables = subject.state.map((declaration): StateVariable => ({
    symbol: getPresent(getValueSymbol(checker, declaration.name)),
    name: getModuleName(declaration.name.getText()),
    type: checker.getTypeAtLocation(declaration.name),
    node: declaration,
    initial: getPresent(declaration.initializer),
    isGhost: false,
  }));
  for (const statement of specFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const initializer = declaration.initializer;
      if (!ts.isIdentifier(declaration.name) || initializer === undefined) {
        throw new TlaTypeScriptError("Give each constant one name and a value", declaration);
      }
      const symbol = getPresent(getValueSymbol(checker, declaration.name));
      if (isLanguageCall(initializer, "ghost")) {
        ghosts.push({
          symbol,
          name: getModuleName(declaration.name.text),
          type: checker.getTypeAtLocation(declaration.name),
          node: declaration,
          initial: initializer.arguments[0],
          isGhost: true,
        });
      }
      if (!ts.isArrowFunction(initializer)) continue;
      if (ts.isBlock(initializer.body)) {
        throw new TlaTypeScriptError(
          "Write a formula as one expression: tla-ts translates it to TLA+ and never runs it",
          initializer.body,
        );
      }
      formulas.set(symbol, {
        symbol,
        name: getModuleName(declaration.name.text),
        node: initializer,
        body: initializer.body,
      });
    }
  }
  const getFormula = (node: ts.Expression) => {
    const formula = formulas.get(getPresent(getValueSymbol(checker, node)));
    if (formula === undefined) {
      throw new TlaTypeScriptError("Pass the name of a formula that this file declares", node);
    }
    return formula;
  };
  const entries = new Map(
    getProperties(contractNode).map((property) => [property.name.getText(), property.value]),
  );
  const getFunction = (name: ts.PropertyName) => {
    const found = [...subject.functions.values()].find(
      (moduleFunction) => moduleFunction.isExported && moduleFunction.name === name.getText(),
    );
    if (found === undefined) {
      throw new TlaTypeScriptError(
        `${name.getText()} isn't a function that ${subjectFile.fileName} declares and exports`,
        name,
      );
    }
    return found;
  };
  const loopsNode = entries.get("loops");
  const loops = new Map(
    (loopsNode === undefined ? [] : getProperties(loopsNode)).map((property) => [
      getFunction(property.name).symbol,
      getElements(property.value).map(getFormula),
    ]),
  );
  const contracts = new Map(
    getProperties(getPresent(entries.get("actions"))).map((property): [ts.Symbol, Contract] => {
      const moduleFunction = getFunction(property.name);
      return [
        moduleFunction.symbol,
        {
          subject: moduleFunction,
          formula: getFormula(property.value),
          loops: loops.get(moduleFunction.symbol) ?? [],
        },
      ];
    }),
  );
  const initNode = entries.get("init");
  if (initNode === undefined && variables.length > 0) {
    throw new TlaTypeScriptError("Give prove() an init formula for the state", contractNode);
  }
  return {
    checker,
    languageFile,
    specFile,
    subjectFile,
    sourceFiles: loaded.program
      .getSourceFiles()
      .filter((file) => !file.isDeclarationFile && file !== specFile && file !== languageFile),
    variables: [...variables, ...ghosts],
    functions: subject.functions,
    formulas,
    init: initNode === undefined ? undefined : getFormula(initNode),
    contracts,
    invariants: getElements(entries.get("invariants")).map(getFormula),
    fairness: getElements(entries.get("fairness")).map((node): Fairness => {
      const operator = isLanguageCall(node, "weakFairness") ? "WF" : "SF";
      if (operator === "SF" && !isLanguageCall(node, "strongFairness")) {
        throw new TlaTypeScriptError("Write fairness as wf(Action) or sf(Action)", node);
      }
      const formula = ts.isCallExpression(node) ? getFormula(node.arguments[0]) : undefined;
      const contract = [...contracts.values()].find((found) => found.formula === formula);
      if (contract === undefined || contract.subject.node.parameters.length > 0) {
        throw new TlaTypeScriptError(
          "Fairness takes the contract of a function without parameters",
          node,
        );
      }
      return { operator, contract };
    }),
    liveness: getElements(entries.get("liveness")).map(getFormula),
    isMutatingObjects: subject.isMutatingObjects,
    createLocalNames: () => createNames(takenNames),
  };
};
