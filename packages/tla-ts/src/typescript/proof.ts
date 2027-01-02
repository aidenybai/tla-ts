import ts from "@typescript/typescript6";
import type { CompileOptions } from "../compile";
import { TlaExportedLawError, TlaTypeScriptError, TlaUnsettledCheckError } from "../errors";
import { getPresent } from "../get-present";
import { hasModifier } from "./context";
import { createNames, getFreshName } from "./names";
import { isBooleanType, isMaybeBooleanType } from "./proof-domains";
import { formatProofModule, PROOF_NAMES, type Definition } from "./proof-module";
import { findSharedValue } from "./proof-sharing";
import {
  createTranslator,
  describe,
  getValueSymbol,
  listExports,
  listMarkedExports,
  MUTATORS,
  type ProofConstant,
  type ProofFunction,
  type ProofModule,
  type StateVariable,
} from "./proof-translate";
import type { FunctionNode } from "./proof-tree";
import { createProofProgram, type FileChecks } from "./program";
import { createModuleResolver, resolveTypedModule } from "./spec/resolve";
import { isSearchLimit } from "./spec/tags";
import { createLanguageSystem } from "../contracts/language-system";
import { getProgramSystem, type ProgramSystem } from "./system";

const Kind = ts.SyntaxKind;

export interface ProofSpec {
  name: string;
  source: string;
  /** What the theorems take for granted. */
  assumptions?: readonly string[];
  /** The laws that running the code settles, before a prover sees them. */
  checks?: readonly string[];
  /** The calls that no contract describes, on paths that the prover must show never run. */
  undescribed?: readonly string[];
  /** The properties that the proof leaves to the model checker. */
  unproved?: readonly string[];
  /** The laws and contracts that assume something, each with a module that proves that nothing meets it. */
  assuming?: readonly AssumingLaw[];
}

export interface AssumingLaw {
  name: string;
  node: ts.Node;
  /** A module that proves that nothing meets what the law assumes. */
  source: string;
  /** A module that holds where some small values meet it. */
  example: string;
}

export const getUnmetMessage = (name: string) =>
  `No input meets what ${name} assumes, so a proof of it would say nothing`;

const getWrittenRoot = (node: ts.Node): ts.Expression | undefined => {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= Kind.FirstAssignment &&
    node.operatorToken.kind <= Kind.LastAssignment
  ) {
    return node.left;
  }
  if (
    (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
    (node.operator === Kind.PlusPlusToken || node.operator === Kind.MinusMinusToken)
  ) {
    return node.operand;
  }
  return ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    MUTATORS.has(node.expression.name.text)
    ? node.expression.expression
    : undefined;
};

const getRootIdentifier = (node: ts.Expression): ts.Identifier | undefined => {
  let current = node;
  for (;;) {
    if (ts.isIdentifier(current)) return current;
    if (
      ts.isPropertyAccessExpression(current) ||
      ts.isElementAccessExpression(current) ||
      ts.isParenthesizedExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isAsExpression(current)
    ) {
      current = current.expression;
      continue;
    }
    return undefined;
  }
};

const isLiteralObject = (node: ts.Expression) =>
  ts.isArrayLiteralExpression(node) ||
  ts.isObjectLiteralExpression(node) ||
  ts.isNewExpression(node);

export const getModuleName = (fileName: string) =>
  getFreshName(
    getPresent(fileName.split(/[\\/]/).at(-1)).replace(/\.(?:tla\.)?[cm]?[jt]sx?$/, ""),
    0,
  );

const getModuleFiles = (entry: ts.SourceFile, checker: ts.TypeChecker, system: ProgramSystem) => {
  const resolveModule = createModuleResolver(entry.fileName, system);
  const files = [entry];
  for (const file of files) {
    for (const statement of file.statements) {
      const specifier =
        ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly !== true
          ? statement.moduleSpecifier
          : ts.isExportDeclaration(statement) && !statement.isTypeOnly
            ? statement.moduleSpecifier
            : undefined;
      if (specifier === undefined || !ts.isStringLiteral(specifier)) continue;
      const declaration = checker.getSymbolAtLocation(specifier)?.valueDeclaration;
      const path = resolveTypedModule(
        resolveModule,
        specifier,
        { isRequire: false },
        entry.fileName,
        system,
      );
      if (path === undefined && declaration?.getSourceFile().isDeclarationFile !== true) {
        throw new TlaTypeScriptError(`tla-ts can't load the module ${specifier.text}`, specifier);
      }
      if (
        declaration !== undefined &&
        ts.isSourceFile(declaration) &&
        !declaration.isDeclarationFile &&
        !files.includes(declaration)
      ) {
        files.push(declaration);
      }
    }
  }
  return files;
};

const readProofModule = (
  entry: ts.SourceFile,
  checker: ts.TypeChecker,
  system: ProgramSystem,
): ProofModule => {
  const getValue = (node: ts.Node) =>
    getValueSymbol(
      checker,
      ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node),
    );
  const getSymbol = (node: ts.Node) => getPresent(getValue(node));
  const files = getModuleFiles(entry, checker, system);
  const written = new Set<ts.Symbol>();
  const findWritten = (node: ts.Node) => {
    const root = getWrittenRoot(node);
    const identifier = root === undefined ? undefined : getRootIdentifier(root);
    const symbol = identifier === undefined ? undefined : getValue(identifier);
    if (symbol !== undefined) written.add(symbol);
    ts.forEachChild(node, findWritten);
  };
  for (const file of files) findWritten(file);
  const names = createNames(PROOF_NAMES);
  const variables: StateVariable[] = [];
  const constants = new Map<ts.Symbol, ProofConstant>();
  const declared: { symbol: ts.Symbol; name: string; node: FunctionNode }[] = [];
  const addFunction = (name: string, symbol: ts.Symbol, node: FunctionNode) => {
    if (node.asteriskToken !== undefined || hasModifier(node, Kind.AsyncKeyword)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${name}: it proves functions that are neither async nor generators`,
        node,
      );
    }
    declared.push({ symbol, name: names.getFresh(name), node });
  };
  const getDefault = (file: ts.SourceFile) => {
    const module = getPresent(checker.getSymbolAtLocation(file));
    return getPresent(
      checker.getExportsOfModule(module).find((symbol) => symbol.escapedName === "default"),
    );
  };
  for (const file of files) {
    const isEntry = file === entry;
    for (const statement of file.statements) {
      if (
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement) ||
        ts.isImportDeclaration(statement) ||
        ts.isExportDeclaration(statement) ||
        (ts.isImportEqualsDeclaration(statement) && statement.isTypeOnly)
      ) {
        continue;
      }
      if (ts.isExportAssignment(statement) && statement.isExportEquals !== true) {
        const expression = statement.expression;
        if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) {
          addFunction("default", getDefault(file), expression);
          continue;
        }
        if (ts.isIdentifier(expression)) continue;
      }
      if (ts.isFunctionDeclaration(statement)) {
        if (
          statement.body === undefined ||
          (statement.name === undefined && !hasModifier(statement, Kind.DefaultKeyword))
        ) {
          throw new TlaTypeScriptError(
            "tla-ts can't prove a function without a name and a body",
            statement,
          );
        }
        addFunction(
          statement.name?.text ?? "default",
          statement.name === undefined ? getDefault(file) : getSymbol(statement.name),
          statement,
        );
        continue;
      }
      if (!ts.isVariableStatement(statement) || hasModifier(statement, Kind.DeclareKeyword)) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove the top-level statement ${describe(statement)}: it proves let, const, function, interface, type, enum, import and export declarations`,
          statement,
        );
      }
      const isExported = isEntry && hasModifier(statement, Kind.ExportKeyword);
      const isConst = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
      for (const declaration of statement.declarationList.declarations) {
        const name = declaration.name;
        if (!ts.isIdentifier(name)) {
          throw new TlaTypeScriptError(
            "tla-ts can't prove a destructuring declaration: name each value",
            declaration,
          );
        }
        const symbol = getSymbol(name);
        const initializer = declaration.initializer;
        if (
          initializer !== undefined &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
        ) {
          if (!isConst && written.has(symbol)) {
            throw new TlaTypeScriptError(
              `tla-ts can't prove the function in the let ${name.text}, which the code changes: keep a function in a const`,
              declaration,
            );
          }
          addFunction(name.text, symbol, initializer);
          continue;
        }
        if (checker.getTypeAtLocation(name).getCallSignatures().length > 0) {
          throw new TlaTypeScriptError(
            `tla-ts can't prove ${name.text}, a function that a call makes: declare it with an arrow function`,
            declaration,
          );
        }
        if (isExported) {
          throw new TlaTypeScriptError(
            `tla-ts can't prove the exported value ${name.text}: export functions, and keep the state in a let`,
            declaration,
          );
        }
        const isState =
          !isConst ||
          (initializer !== undefined && isLiteralObject(initializer) && written.has(symbol));
        if (isState) {
          variables.push({
            symbol,
            name: names.getFresh(name.text),
            node: declaration,
            type: checker.getTypeAtLocation(name),
          });
        } else {
          constants.set(symbol, { symbol, name: names.getFresh(name.text), node: declaration });
        }
      }
    }
  }
  if (variables.length === 0) {
    throw new TlaTypeScriptError(
      "tla-ts finds no state to prove: declare the state with a top-level let",
      entry,
    );
  }
  const stateSymbols = new Set(variables.map((variable) => variable.symbol));
  const shared = findSharedValue({ checker, files, stateSymbols, getSymbol: getValue });
  if (shared !== undefined) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove a program that may store ${describe(shared)} while something else holds the same object, where a write into one changes both: store a copy`,
      shared,
    );
  }
  const declaredSymbols = new Set(declared.map((declaredFunction) => declaredFunction.symbol));
  const exported = new Set<ts.Symbol>();
  const entrySymbol = checker.getSymbolAtLocation(entry);
  for (const symbol of entrySymbol === undefined ? [] : checker.getExportsOfModule(entrySymbol)) {
    const value = getPresent(getValueSymbol(checker, symbol));
    if (declared.some((inner) => inner.symbol === value && isSearchLimit(inner.node))) continue;
    if (declaredSymbols.has(value)) exported.add(value);
    else if (stateSymbols.has(value) || constants.has(value)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the exported value ${symbol.name}: export functions, and keep the state in a let`,
        getPresent(symbol.declarations?.[0]),
      );
    }
  }
  const writes = new Map<ts.Symbol, boolean>();
  const reads = new Map<ts.Symbol, Set<ts.Symbol>>();
  const callees = new Map<ts.Symbol, Set<ts.Symbol>>();
  for (const declaredFunction of declared) {
    const called = new Set<ts.Symbol>();
    const read = new Set<ts.Symbol>();
    let isWriting = false;
    const visit = (node: ts.Node) => {
      const root = getWrittenRoot(node);
      const identifier = root === undefined ? undefined : getRootIdentifier(root);
      const target = identifier === undefined ? undefined : getValue(identifier);
      if (target !== undefined && stateSymbols.has(target)) isWriting = true;
      if (ts.isIdentifier(node)) {
        const symbol = getValue(node);
        if (symbol !== undefined && declaredSymbols.has(symbol)) called.add(symbol);
        if (symbol !== undefined && stateSymbols.has(symbol)) read.add(symbol);
      }
      ts.forEachChild(node, visit);
    };
    visit(declaredFunction.node);
    writes.set(declaredFunction.symbol, isWriting);
    reads.set(declaredFunction.symbol, read);
    callees.set(declaredFunction.symbol, called);
  }
  let isChanged = true;
  while (isChanged) {
    isChanged = false;
    for (const [symbol, called] of callees) {
      const read = getPresent(reads.get(symbol));
      for (const callee of called) {
        if (writes.get(callee) === true && writes.get(symbol) !== true) {
          writes.set(symbol, true);
          isChanged = true;
        }
        for (const calleeRead of getPresent(reads.get(callee))) {
          if (read.has(calleeRead)) continue;
          read.add(calleeRead);
          isChanged = true;
        }
      }
    }
  }
  return {
    checker,
    variables,
    constants,
    functions: new Map(
      declared.map((declaredFunction) => [
        declaredFunction.symbol,
        {
          ...declaredFunction,
          isExported: exported.has(declaredFunction.symbol),
          isWriting: writes.get(declaredFunction.symbol) === true,
          reads: getPresent(reads.get(declaredFunction.symbol)),
        },
      ]),
    ),
    takenNames: new Set([
      ...variables.map((variable) => variable.name),
      ...[...constants.values()].map((constant) => constant.name),
      ...declared.map((declaredFunction) => declaredFunction.name),
    ]),
    written,
  };
};

const getReturnType = (checker: ts.TypeChecker, proofFunction: ProofFunction) =>
  checker.getSignatureFromDeclaration(proofFunction.node)?.getReturnType();

const printProofModule = (name: string, module: ProofModule, entry: ts.SourceFile) => {
  const checker = module.checker;
  const translator = createTranslator(module);
  const functions = [...module.functions.values()];
  const isInvariant = (proofFunction: ProofFunction) => {
    const returnType = getReturnType(checker, proofFunction);
    const returnsBoolean = returnType !== undefined && isBooleanType(returnType);
    if (returnsBoolean && proofFunction.isWriting && proofFunction.isExported) {
      throw new TlaTypeScriptError(
        `tla-ts can't tell whether ${proofFunction.name} is an action or an invariant: it returns a boolean, as an invariant does, and writes the state, as an action does. Return nothing from an action, and write no state in an invariant`,
        proofFunction.node,
      );
    }
    return proofFunction.isExported && !proofFunction.isWriting && returnsBoolean;
  };
  const isOwn = (node: ts.Node) => node.getSourceFile() === entry;
  for (const constant of module.constants.values()) {
    if (isOwn(constant.node)) translator.defineConstant(constant);
  }
  for (const proofFunction of functions) {
    if (
      isOwn(proofFunction.node) &&
      translator.isOperator(proofFunction) &&
      !isInvariant(proofFunction)
    ) {
      translator.defineOperator(proofFunction);
    }
  }
  const actions = functions
    .filter((proofFunction) => proofFunction.isExported && proofFunction.isWriting)
    .map((proofFunction) => translator.getAction(proofFunction));
  const invariantDefinitions: Definition[] = [];
  const invariants = functions
    .filter(isInvariant)
    .map((proofFunction) => translator.defineOperator(proofFunction, invariantDefinitions));
  const variables = module.variables.map((variable) => ({
    name: variable.name,
    domain: translator.getVariableDomain(variable),
    init: translator.getInit(variable),
  }));
  const unsettled = functions.find((proofFunction) => {
    const returnType = getReturnType(checker, proofFunction);
    return (
      proofFunction.isExported &&
      !proofFunction.isWriting &&
      proofFunction.node.parameters.length === 0 &&
      returnType !== undefined &&
      isMaybeBooleanType(returnType)
    );
  });
  if (unsettled !== undefined) throw new TlaUnsettledCheckError(unsettled.name, unsettled.node);
  return formatProofModule({
    name,
    variables,
    definitions: translator.definitions,
    actions,
    invariantDefinitions,
    invariants,
    isEachInvariantProved: false,
  });
};

const RECORD_FIELD = /[[,]\s*([\p{ID_Continue}$]+)\s+\|->/gu;

const findPropertyName = (root: ts.Node, name: string): ts.Node | undefined =>
  ts.isObjectLiteralElement(root) && root.name !== undefined && root.name.getText() === name
    ? root.name
    : ts.forEachChild(root, (child) => findPropertyName(child, name));

const createFieldError = (files: readonly ts.SourceFile[], name: string) =>
  new TlaTypeScriptError(
    `tla-ts can't prove the property ${name}: TLA+ has no field of that name`,
    files.map((file) => findPropertyName(file, name)).find((found) => found !== undefined),
  );

const TRANSLATED_TAGS = new Set(["invariant", "fair", "strongFair"]);

export const compileProofSpec = (options: CompileOptions, fileChecks?: FileChecks): ProofSpec => {
  const fileName = (options.fileName ?? "spec.ts").replaceAll("\\", "/");
  const system = createLanguageSystem(getProgramSystem(options, fileName), "prove-import");
  const program = createProofProgram(options, fileName, system, fileChecks);
  const law = listMarkedExports(program.sourceFile, program.checker).find((marked) =>
    [...marked.tags.keys()].some((tag) => !TRANSLATED_TAGS.has(tag)),
  );
  if (law !== undefined) throw new TlaExportedLawError(law.name, law.node);
  const held = listExports(program.sourceFile, program.checker).find((listed) =>
    listed.path.includes("."),
  );
  if (held !== undefined) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove ${held.path}, which a namespace holds`,
      held.symbol.declarations?.[0] ?? program.sourceFile,
    );
  }
  const name = getModuleName(fileName);
  const source = printProofModule(
    name,
    readProofModule(program.sourceFile, program.checker, system),
    program.sourceFile,
  );
  const field = [...source.matchAll(RECORD_FIELD)]
    .map((match) => match[1])
    .find((candidate) => getFreshName(candidate, 0) !== candidate);
  if (field === undefined) return { name, source };
  throw createFieldError(program.sourceFiles, field);
};
