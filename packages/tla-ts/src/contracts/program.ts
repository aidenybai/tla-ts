import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import { createNames, type Names } from "../typescript/names";

export const LANGUAGE_MODULE = "tla";

const SPEC_SUFFIX = ".tla.ts";

type FunctionNode = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;

export interface StateVariable {
  name: string;
  field: string;
  type: ts.Type;
  node: ts.Node;
  source: ts.VariableDeclaration | undefined;
}

export interface ModuleFunction {
  symbol: ts.Symbol;
  name: string;
  node: FunctionNode;
  isExported: boolean;
  isWriting: boolean;
}

interface NamedDeclaration {
  symbol: ts.Symbol;
  name: string;
  node: ts.VariableDeclaration;
  isExported: boolean;
}

export interface OperatorDefinition extends NamedDeclaration {
  kind: "operator";
  lambda: ts.ArrowFunction;
}

export interface ContractDefinition extends NamedDeclaration {
  kind: "contract";
  subject: ts.Expression;
  lambda: ts.ArrowFunction;
}

export interface ValueDefinition extends NamedDeclaration {
  kind: "constant" | "value" | "instance" | "assume" | "theorem";
}

export type Definition = OperatorDefinition | ContractDefinition | ValueDefinition;

export interface SpecFile {
  file: ts.SourceFile;
  moduleName: string;
  stateType: ts.Type | undefined;
  definitions: ReadonlyMap<ts.Symbol, Definition>;
  calls: readonly ts.CallExpression[];
}

export interface Contract {
  subject: ModuleFunction;
  definition: ContractDefinition;
  loops: readonly ts.ArrowFunction[];
}

export interface Fairness {
  operator: "WF" | "SF";
  contract: Contract;
}

export interface SpecProgram {
  checker: ts.TypeChecker;
  languageFile: ts.SourceFile;
  main: SpecFile;
  specFiles: ReadonlyMap<ts.SourceFile, SpecFile>;
  sourceFiles: readonly ts.SourceFile[];
}

export interface ContractModule extends SpecProgram {
  subjectFile: ts.SourceFile;
  variables: readonly StateVariable[];
  functions: ReadonlyMap<ts.Symbol, ModuleFunction>;
  init: OperatorDefinition | undefined;
  contracts: ReadonlyMap<ts.Symbol, Contract>;
  invariants: readonly OperatorDefinition[];
  fairness: readonly Fairness[];
  liveness: readonly OperatorDefinition[];
  isMutatingObjects: boolean;
  generated: GeneratedNames;
  createLocalNames: () => Names;
}

interface GeneratedNames {
  typeOk: string;
  init: string;
  next: string;
  spec: string;
  inv: string;
  invariance: string;
  vars: string;
}

const TEMPORAL_OPERATORS = new Set([
  "always",
  "eventually",
  "leadsTo",
  "WF",
  "SF",
  "whilePlus",
  "EE",
  "AA",
]);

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

export const getOperatorName = (
  program: Pick<SpecProgram, "checker" | "languageFile">,
  outer: ts.Expression,
) => {
  const node = skipWrappers(outer);
  if (!ts.isPropertyAccessExpression(node)) return undefined;
  const symbol = getValueSymbol(program.checker, node);
  const owner = symbol?.valueDeclaration?.parent;
  return owner?.getSourceFile() === program.languageFile &&
    ts.isInterfaceDeclaration(owner) &&
    owner.name.text === "Language"
    ? symbol?.name
    : undefined;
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

const loadProgram = (specPath: string, languagePath: string) => {
  const program = ts.createProgram([specPath], {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    paths: { [LANGUAGE_MODULE]: [languagePath] },
  });
  const specFile = program.getSourceFile(specPath);
  const languageFile = program.getSourceFile(languagePath);
  if (specFile === undefined) throw new TlaTypeScriptError(`Can't read ${specPath}`);
  if (languageFile === undefined) {
    throw new TlaTypeScriptError(`Import TLA from "${LANGUAGE_MODULE}"`, specFile);
  }
  const problem = ts.getPreEmitDiagnostics(program).at(0);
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

const getModuleName = (fileName: string) =>
  fileName
    .slice(fileName.lastIndexOf("/") + 1, -SPEC_SUFFIX.length)
    .replace(/(?:^|-)(\w)(?=.*-|(?<=-\w))/g, (_match, letter: string) => letter.toUpperCase());

const isAmbient = (statement: ts.VariableStatement) =>
  statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword) === true;

const readSpecFile = (
  program: Pick<SpecProgram, "checker" | "languageFile">,
  file: ts.SourceFile,
): SpecFile => {
  const checker = program.checker;
  const definitions = new Map<ts.Symbol, Definition>();
  const calls: ts.CallExpression[] = [];
  let stateType: ts.Type | undefined;
  const addDeclaration = (declaration: ts.VariableDeclaration, statement: ts.VariableStatement) => {
    if (!ts.isIdentifier(declaration.name)) {
      throw new TlaTypeScriptError("Give each definition one name", declaration);
    }
    if ((ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) === 0) {
      throw new TlaTypeScriptError(
        "A .tla.ts file has no variables of its own: declare state as a field of State",
        declaration,
      );
    }
    const symbol = getPresent(getValueSymbol(checker, declaration.name));
    const base = {
      symbol,
      name: declaration.name.text,
      node: declaration,
      isExported:
        statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ===
        true,
    };
    if (isAmbient(statement)) {
      definitions.set(symbol, { ...base, kind: "constant" });
      return;
    }
    const initializer = skipWrappers(getPresent(declaration.initializer));
    if (ts.isArrowFunction(initializer)) {
      definitions.set(symbol, { ...base, kind: "operator", lambda: initializer });
      return;
    }
    const operator = ts.isCallExpression(initializer)
      ? getOperatorName(program, initializer.expression)
      : undefined;
    if (ts.isCallExpression(initializer) && operator === "contract") {
      const [subject, lambda] = initializer.arguments;
      if (!ts.isArrowFunction(lambda)) {
        throw new TlaTypeScriptError(
          "Write the contract here, as (args, pre, post, exit) => formula",
          lambda,
        );
      }
      definitions.set(symbol, { ...base, kind: "contract", subject, lambda });
      return;
    }
    definitions.set(symbol, {
      ...base,
      kind:
        operator === "INSTANCE"
          ? "instance"
          : operator === "assume" || operator === "theorem"
            ? operator
            : "value",
    });
  };
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        addDeclaration(declaration, statement);
      }
      continue;
    }
    if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      if (statement.name.text === "State") stateType = checker.getTypeAtLocation(statement.name);
      continue;
    }
    if (ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression)) {
      const operator = getOperatorName(program, statement.expression.expression);
      if (operator === "assume" || operator === "theorem" || operator === "loopInvariant") {
        calls.push(statement.expression);
        continue;
      }
    }
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) continue;
    throw new TlaTypeScriptError(
      "A .tla.ts file holds definitions: tla-ts translates it to TLA+ and never runs it",
      statement,
    );
  }
  return { file, moduleName: getModuleName(file.fileName), stateType, definitions, calls };
};

export const readSpecProgram = (specPath: string, languagePath: string): SpecProgram => {
  const loaded = loadProgram(specPath, languagePath);
  const program = { checker: loaded.program.getTypeChecker(), languageFile: loaded.languageFile };
  const sources = loaded.program
    .getSourceFiles()
    .filter((file) => !file.isDeclarationFile && file !== loaded.languageFile);
  const specFiles = new Map(
    sources
      .filter((file) => file.fileName.endsWith(SPEC_SUFFIX))
      .map((file) => [file, readSpecFile(program, file)]),
  );
  return {
    ...program,
    main: getPresent(specFiles.get(loaded.specFile)),
    specFiles,
    sourceFiles: sources.filter((file) => !specFiles.has(file)),
  };
};

export const isContractProgram = (program: SpecProgram) =>
  [...program.main.definitions.values()].some((definition) => definition.kind === "contract");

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

export const isTemporal = (program: SpecProgram, definition: OperatorDefinition) => {
  const seen = new Set<Definition>();
  const visit = (node: ts.Node): boolean => {
    if (ts.isPropertyAccessExpression(node)) {
      const operator = getOperatorName(program, node);
      if (operator !== undefined) return TEMPORAL_OPERATORS.has(operator);
    }
    if (ts.isIdentifier(node)) {
      const symbol = getValueSymbol(program.checker, node);
      const declaration = symbol?.valueDeclaration;
      const used =
        symbol === undefined || declaration === undefined
          ? undefined
          : program.specFiles.get(declaration.getSourceFile())?.definitions.get(symbol);
      if (used?.kind === "operator" && !seen.has(used)) {
        seen.add(used);
        if (visit(used.lambda.body)) return true;
      }
    }
    return ts.forEachChild(node, visit) ?? false;
  };
  return visit(definition.lambda.body);
};

export const getConjuncts = (outer: ts.Expression): ts.Expression[] => {
  const node = skipWrappers(outer);
  return ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ? [...getConjuncts(node.left), ...getConjuncts(node.right)]
    : [node];
};

const readFairness = (
  program: SpecProgram,
  definition: OperatorDefinition,
  contracts: readonly Contract[],
) => {
  const body = definition.lambda.body;
  const contractsBySymbol = new Map(
    contracts.map((contract) => [contract.definition.symbol, contract]),
  );
  return (ts.isBlock(body) ? [] : getConjuncts(body)).map((node): Fairness => {
    const operator = ts.isCallExpression(node)
      ? getOperatorName(program, node.expression)
      : undefined;
    if (!ts.isCallExpression(node) || (operator !== "WF" && operator !== "SF")) {
      throw new TlaTypeScriptError(
        "Write Fairness as TLA.WF(…) and TLA.SF(…) of contracts, joined with &&",
        node,
      );
    }
    const symbol = getValueSymbol(program.checker, node.arguments[0]);
    const contract = symbol === undefined ? undefined : contractsBySymbol.get(symbol);
    if (
      contract === undefined ||
      contract.subject.node.parameters.length > 0 ||
      node.arguments.length > 1
    ) {
      throw new TlaTypeScriptError(
        "Fairness takes the contract of a function without parameters",
        node,
      );
    }
    return { operator, contract };
  });
};

export const readContractModule = (program: SpecProgram): ContractModule => {
  const checker = program.checker;
  const main = program.main;
  const definitions = [...main.definitions.values()];
  const contractDefinitions = definitions.filter((definition) => definition.kind === "contract");
  const first = getPresent(contractDefinitions[0]);
  const subjectFile = getPresent(
    getValueSymbol(checker, first.subject)?.valueDeclaration,
  ).getSourceFile();
  const subject = readSubject(subjectFile, checker);
  const takenNames = new Set(definitions.map((definition) => definition.name));
  const moduleNames = createNames(new Set([...takenNames, "contractCall", "contractDepth"]));
  const generated: GeneratedNames = {
    typeOk: moduleNames.getFresh("ModuleTypes"),
    init: moduleNames.getFresh("ModuleInit"),
    next: moduleNames.getFresh("ModuleNext"),
    spec: moduleNames.getFresh("ModuleSpec"),
    inv: moduleNames.getFresh("ModuleInv"),
    invariance: moduleNames.getFresh("ModuleInvariance"),
    vars: moduleNames.getFresh("moduleVars"),
  };
  const moduleSymbol = getPresent(checker.getSymbolAtLocation(subjectFile));
  const moduleExports = new Set(
    checker.getExportsOfModule(moduleSymbol).map((symbol) => symbol.name),
  );
  const stateNode = main.stateType === undefined ? undefined : main.file;
  const variables = subject.state.map((declaration): StateVariable => ({
    name: moduleNames.getFresh(declaration.name.getText()),
    field: declaration.name.getText(),
    type: checker.getTypeAtLocation(declaration.name),
    node: declaration,
    source: declaration,
  }));
  const ghosts = (main.stateType?.getProperties() ?? [])
    .filter((property) => !moduleExports.has(property.name))
    .map((property): StateVariable => ({
      name: moduleNames.getFresh(property.name),
      field: property.name,
      type: checker.getTypeOfSymbol(property),
      node: property.valueDeclaration ?? getPresent(stateNode),
      source: undefined,
    }));
  for (const variable of [...variables, ...ghosts]) takenNames.add(variable.name);
  for (const name of Object.values(generated)) takenNames.add(name);
  const getFunction = (node: ts.Expression) => {
    const symbol = getValueSymbol(checker, node);
    const found = symbol === undefined ? undefined : subject.functions.get(symbol);
    if (found === undefined || !found.isExported) {
      throw new TlaTypeScriptError(
        `${node.getText()} isn't a function that ${subjectFile.fileName} declares and exports`,
        node,
      );
    }
    return found;
  };
  const loops = new Map<ts.Symbol, ts.ArrowFunction[]>();
  for (const call of main.calls) {
    if (getOperatorName(program, call.expression) !== "loopInvariant") continue;
    const [subjectNode, lambda] = call.arguments;
    if (!ts.isArrowFunction(lambda) || ts.isBlock(lambda.body)) {
      throw new TlaTypeScriptError(
        "Write the loop invariant as (args, pre, post, locals) => formula",
        lambda,
      );
    }
    const symbol = getFunction(subjectNode).symbol;
    loops.set(symbol, [...(loops.get(symbol) ?? []), lambda]);
  }
  const contracts = new Map<ts.Symbol, Contract>();
  for (const definition of contractDefinitions) {
    const found = getFunction(definition.subject);
    if (contracts.has(found.symbol)) {
      throw new TlaTypeScriptError(`${found.name} has two contracts`, definition.node);
    }
    contracts.set(found.symbol, {
      subject: found,
      definition,
      loops: loops.get(found.symbol) ?? [],
    });
  }
  const operators = definitions.filter((definition) => definition.kind === "operator");
  const init = operators.find((definition) => definition.name === "Init");
  if (init === undefined && variables.length > 0) {
    throw new TlaTypeScriptError(
      "Declare Init, which says what the state starts as: const Init = (state: State) => …",
      main.file,
    );
  }
  const fairness = operators.find((definition) => definition.name === "Fairness");
  const claims = operators.filter(
    (definition) => definition.isExported && definition !== init && definition !== fairness,
  );
  for (const claim of claims) {
    if (
      claim.lambda.parameters.some(
        (parameter) => checker.getTypeAtLocation(parameter) !== main.stateType,
      ) ||
      claim.lambda.parameters.length > 1
    ) {
      throw new TlaTypeScriptError(
        `tla-ts proves each formula that a contract file exports, and ${claim.name} takes more than one state: remove its export`,
        claim.node,
      );
    }
  }
  return {
    ...program,
    subjectFile,
    variables: [...variables, ...ghosts],
    functions: subject.functions,
    init,
    contracts,
    invariants: claims.filter((claim) => !isTemporal(program, claim)),
    fairness:
      fairness === undefined ? [] : readFairness(program, fairness, [...contracts.values()]),
    liveness: claims.filter((claim) => isTemporal(program, claim)),
    isMutatingObjects: subject.isMutatingObjects,
    generated,
    createLocalNames: () => createNames(takenNames),
  };
};
