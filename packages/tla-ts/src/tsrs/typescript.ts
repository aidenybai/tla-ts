import {
  canHaveDecorators,
  canHaveModifiers,
  createScanner,
  escapeLeadingUnderscores,
  findAncestor,
  getCombinedNodeFlags,
  getNameOfDeclaration,
  getTextOfJSDocComment,
  InternalSymbolName,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isArrayTypeNode,
  isArrowFunction,
  isAsExpression,
  isAwaitExpression,
  isBigIntLiteral,
  isBinaryExpression,
  isBlock,
  isBreakOrContinueStatement,
  isBreakStatement,
  isCallExpression,
  isCallSignatureDeclaration,
  isCaseBlock,
  isCaseClause,
  isCaseOrDefaultClause,
  isCatchClause,
  isClassDeclaration,
  isClassElement,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isComputedPropertyName,
  isConditionalExpression,
  isConstructorDeclaration,
  isConstTypeReference,
  isContinueStatement,
  isDebuggerStatement,
  isDecorator,
  isDefaultClause,
  isDeleteExpression,
  isDoStatement,
  isElementAccessExpression,
  isEmptyStatement,
  isEnumDeclaration,
  isEnumMember,
  isExportAssignment,
  isExportDeclaration,
  isExportSpecifier,
  isExpression,
  isExpressionStatement,
  isExternalModuleReference,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLike,
  isFunctionTypeNode,
  isGetAccessorDeclaration,
  isHeritageClause,
  isIdentifier,
  isIfStatement,
  isImportClause,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isImportSpecifier,
  isImportTypeNode,
  isIndexSignatureDeclaration,
  isInferTypeNode,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isIterationStatement,
  isJSDoc,
  isJsxAttribute,
  isJsxAttributes,
  isJsxElement,
  isJsxFragment,
  isJsxSelfClosingElement,
  isLabeledStatement,
  isLiteralExpression,
  isLiteralTypeNode,
  isMappedTypeNode,
  isMemberName,
  isMetaProperty,
  isMethodDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isNamedExports,
  isNamedImports,
  isNamedTupleMember,
  isNamespaceExport,
  isNamespaceExportDeclaration,
  isNamespaceImport,
  isNewExpression,
  isNonNullChain,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isOptionalChain,
  isOptionalTypeNode,
  isParenthesizedExpression,
  isParenthesizedTypeNode,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isQualifiedName,
  isRegularExpressionLiteral,
  isRestTypeNode,
  isReturnStatement,
  isSatisfiesExpression,
  isSemicolonClassElement,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStatement,
  isStringLiteral,
  isSwitchStatement,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isTemplateSpan,
  isThrowStatement,
  isToken,
  isTryStatement,
  isTupleTypeNode,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeNode,
  isTypeOfExpression,
  isTypeOnlyImportDeclaration,
  isTypeOperatorNode,
  isTypeParameterDeclaration,
  isTypeQueryNode,
  isTypeReferenceNode,
  isUnionTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  isVoidExpression,
  isWhileStatement,
  isWithStatement,
  isYieldExpression,
  LanguageVariant,
  ModifierFlags,
  NodeFlags,
  ScriptKind,
  ScriptTarget,
  SyntaxKind,
  tokenToString,
} from "tsrs/ast";
import type { CompilerOptions } from "tsrs/proto";
import {
  DiagnosticCategory,
  ElementFlags,
  IndexKind,
  JsxEmit,
  ModuleDetectionKind,
  ModuleKind,
  ModuleResolutionKind,
  NodeBuilderFlags,
  ObjectFlags,
  SignatureKind,
  SymbolFlags,
  TypeFlags,
  TypePredicateKind,
} from "tsrs/sync";
import { getParentDirectory } from "../paths";
import {
  type ConfigHost,
  findConfigFile,
  getReferencedOptions,
  parseConfigFile,
  resolveProjectReferencePath,
} from "./config";
import { openConnection } from "./connection";
import { type Diagnostic, flattenDiagnosticMessageText } from "./diagnostics";
import { createEmitter } from "./emit";
import { matchFiles } from "./match-files";
import {
  getDeclaredModifierFlags,
  getJSDocCommentsAndTags,
  getJSDocReturnType,
  getJSDocTags,
  getJSDocType,
} from "./js-doc";
import { type ParentNode, type SourceFile, SyntaxNode } from "./nodes";
import {
  type CompilerHost,
  createProgram,
  type CreateProgramOptions,
  type CreateSourceFileOptions,
  createSourceFile,
  LIBRARY_DIRECTORY,
  type Program,
} from "./program";
import {
  getDefaultLibFileName,
  getEmitScriptTarget,
  getImpliedNodeFormatForFile,
  getSetExternalModuleIndicator,
  ModuleResolutionCache,
  type ProjectRedirect,
  type ResolutionHost,
} from "./resolution";
import { Session } from "./session";
import { factory, setTextRange, transform, visitEachChild } from "./synthetic";
import { createSystem } from "./system";

const LIBRARY_LOCATION = LIBRARY_DIRECTORY.slice(0, -1);

const session = new Session(openConnection);
const sys = createSystem();
const emitter = createEmitter(session);

const parseSourceFile = (
  fileName: string,
  text: string,
  options: number | CreateSourceFileOptions,
  _shouldSetParents?: boolean,
  scriptKind?: number,
) => createSourceFile(session, fileName, text, options, scriptKind);

const isOneOf =
  (...kinds: readonly SyntaxKind[]) =>
  (node: ParentNode) =>
    kinds.includes(node.kind);

const getModifierNodes = (node: SyntaxNode, isWanted: (kind: SyntaxKind) => boolean) => {
  const modifiers = Array.isArray(node.modifiers)
    ? node.modifiers.filter((modifier) => isWanted(modifier.kind))
    : [];
  return modifiers.length === 0 ? undefined : modifiers;
};

const isFunctionBody = (node: SyntaxNode) => {
  const parent = node.parent;
  return (
    parent !== undefined &&
    (parent.kind === SyntaxKind.TryStatement ||
      parent.kind === SyntaxKind.CatchClause ||
      isFunctionLike(Object(parent)))
  );
};

const readLibrary = (path: string) =>
  path.startsWith(LIBRARY_DIRECTORY)
    ? createProgram(session, {
        rootNames: [path],
        options: { noLib: true, noResolve: true, types: [] },
      }).getSourceFile(path)?.text
    : undefined;

const createCompilerHost = (_options: CompilerOptions): CompilerHost & Record<string, unknown> => {
  const readFile = (path: string) => readLibrary(path) ?? sys.readFile(path);
  return {
    ...sys,
    readFile,
    getSourceFile: (fileName, options) => {
      const text = readFile(fileName);
      return text === undefined ? undefined : parseSourceFile(fileName, text, options);
    },
    getDefaultLibLocation: () => LIBRARY_LOCATION,
    getDefaultLibFileName: (options: CompilerOptions) =>
      `${LIBRARY_DIRECTORY}${getDefaultLibFileName(options)}`,
    getCanonicalFileName: (name: string) =>
      sys.useCaseSensitiveFileNames ? name : name.toLowerCase(),
    useCaseSensitiveFileNames: () => sys.useCaseSensitiveFileNames,
    getNewLine: () => "\n",
    writeFile: () => undefined,
  };
};

const PARAMETER_PROPERTY_MODIFIERS = [
  SyntaxKind.PublicKeyword,
  SyntaxKind.PrivateKeyword,
  SyntaxKind.ProtectedKeyword,
  SyntaxKind.ReadonlyKeyword,
  SyntaxKind.OverrideKeyword,
];

const typescript = {
  canHaveDecorators,
  canHaveModifiers,
  DiagnosticCategory,
  ElementFlags,
  escapeLeadingUnderscores,
  findAncestor,
  getCombinedModifierFlags: getDeclaredModifierFlags,
  getCombinedNodeFlags,
  getJSDocCommentsAndTags,
  getJSDocTags,
  getNameOfDeclaration: (node: ParentNode | undefined) => {
    if (node === undefined || node.kind === SyntaxKind.Identifier) return node;
    const name: unknown = getNameOfDeclaration(Object(node));
    return name instanceof SyntaxNode && name.kind === SyntaxKind.PropertyAccessExpression
      ? name.name
      : name;
  },
  getTextOfJSDocComment,
  IndexKind,
  InternalSymbolName,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isArrayTypeNode,
  isArrowFunction,
  isAsExpression,
  isAwaitExpression,
  isBigIntLiteral,
  isBinaryExpression,
  isBlock,
  isBreakOrContinueStatement,
  isBreakStatement,
  isCallExpression,
  isCallSignatureDeclaration,
  isCaseBlock,
  isCaseClause,
  isCaseOrDefaultClause,
  isCatchClause,
  isClassDeclaration,
  isClassElement,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isComputedPropertyName,
  isConditionalExpression,
  isConstructorDeclaration,
  isConstTypeReference,
  isContinueStatement,
  isDebuggerStatement,
  isDecorator,
  isDefaultClause,
  isDeleteExpression,
  isDoStatement,
  isElementAccessExpression,
  isEmptyStatement,
  isEnumDeclaration,
  isEnumMember,
  isExportAssignment,
  isExportDeclaration,
  isExportSpecifier,
  isExpressionStatement,
  isExternalModuleReference,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLike,
  isFunctionTypeNode,
  isGetAccessorDeclaration,
  isHeritageClause,
  isIdentifier,
  isIfStatement,
  isImportClause,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isImportSpecifier,
  isImportTypeNode,
  isIndexSignatureDeclaration,
  isInferTypeNode,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isIterationStatement,
  isJSDoc,
  isJsxAttribute,
  isJsxAttributes,
  isJsxElement,
  isJsxFragment,
  isJsxSelfClosingElement,
  isLabeledStatement,
  isLiteralTypeNode,
  isMappedTypeNode,
  isMemberName,
  isMetaProperty,
  isMethodDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isNamedExports,
  isNamedImports,
  isNamedTupleMember,
  isNamespaceExport,
  isNamespaceExportDeclaration,
  isNamespaceImport,
  isNewExpression,
  isNonNullChain,
  isNonNullExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isOptionalChain,
  isOptionalTypeNode,
  isParenthesizedExpression,
  isParenthesizedTypeNode,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isQualifiedName,
  isRegularExpressionLiteral,
  isRestTypeNode,
  isReturnStatement,
  isSatisfiesExpression,
  isSemicolonClassElement,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isSwitchStatement,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isTemplateSpan,
  isThrowStatement,
  isToken,
  isTryStatement,
  isTupleTypeNode,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeOfExpression,
  isTypeOnlyImportDeclaration,
  isTypeOperatorNode,
  isTypeParameterDeclaration,
  isTypeQueryNode,
  isTypeReferenceNode,
  isUnionTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  isVoidExpression,
  isWhileStatement,
  isWithStatement,
  isYieldExpression,
  JsxEmit,
  LanguageVariant,
  ModifierFlags,
  ModuleDetectionKind,
  ModuleKind,
  ModuleResolutionKind,
  NodeBuilderFlags,
  ObjectFlags,
  ScriptKind,
  SignatureKind,
  SymbolFlags,
  tokenToString,
  TypeFlags,
  TypePredicateKind,
  version: "7.1.2",
  SyntaxKind: {
    ...SyntaxKind,
    EndOfFileToken: SyntaxKind.EndOfFile,
    [SyntaxKind.EndOfFile]: "EndOfFileToken",
    JSDocFunctionType: -1,
  },
  ScriptTarget: { ...ScriptTarget, LatestStandard: ScriptTarget.ES2025 },
  NodeFlags,
  JSDocParsingMode: { ParseAll: 0, ParseNone: 1, ParseForTypeErrors: 2, ParseForTypeInfo: 3 },
  EmitHint: { Unspecified: 4 },
  Extension: {
    Ts: ".ts",
    Tsx: ".tsx",
    Dts: ".d.ts",
    Js: ".js",
    Jsx: ".jsx",
    Json: ".json",
    Mjs: ".mjs",
    Mts: ".mts",
    Dmts: ".d.mts",
    Cjs: ".cjs",
    Cts: ".cts",
    Dcts: ".d.cts",
  },
  sys,
  matchFiles,
  factory: {
    ...factory,
    createSourceFile: () => parseSourceFile("", "", ScriptTarget.ESNext),
  },
  transform,
  visitEachChild,
  visitNode: (node: SyntaxNode, visit: (node: SyntaxNode) => SyntaxNode) => visit(node),
  setTextRange,
  ...emitter,
  createSourceFile: parseSourceFile,
  createProgram: (
    given: readonly string[] | (CreateProgramOptions & { host?: Partial<ConfigHost> }),
    options: CompilerOptions = {},
    host?: CompilerHost & Partial<ConfigHost>,
  ) => {
    if (!("rootNames" in given)) return createProgram(session, { rootNames: given, options, host });
    const readDirectory = given.host?.readDirectory;
    return createProgram(session, {
      ...given,
      referencedOptions:
        given.host === undefined || readDirectory === undefined
          ? undefined
          : getReferencedOptions(
              session,
              given.projectReferences ?? [],
              {
                ...given.host,
                readDirectory,
                onUnRecoverableConfigFileDiagnostic: () => undefined,
              },
              readDirectory === sys.readDirectory,
            ),
    });
  },
  createCompilerHost,
  createModuleResolutionCache: (
    _directory: string,
    _getCanonicalName: (name: string) => string,
    options: CompilerOptions = {},
  ) => new ModuleResolutionCache(session, options),
  resolveModuleName: (
    name: string,
    containingFile: string,
    options: CompilerOptions,
    host: ResolutionHost,
    cache = new ModuleResolutionCache(session, options),
    redirect?: ProjectRedirect,
    mode?: number,
  ) => cache.getRedirected(redirect).resolve(name, getParentDirectory(containingFile), mode, host),
  getImpliedNodeFormatForFile,
  getEmitScriptTarget,
  getSetExternalModuleIndicator,
  isGlobalScopeAugmentation: (node: SyntaxNode) =>
    node.keyword === SyntaxKind.ModuleKeyword &&
    node.name instanceof SyntaxNode &&
    node.name.kind === SyntaxKind.Identifier &&
    node.name.text === "global",
  getDefaultLibFileName,
  getParsedCommandLineOfConfigFile: (
    configPath: string,
    _options: CompilerOptions,
    host: Parameters<typeof parseConfigFile>[2],
  ) => parseConfigFile(session, configPath, host, host.readDirectory === sys.readDirectory),
  getConfigFileParsingDiagnostics: (parsed: { errors: readonly Diagnostic[] }) => parsed.errors,
  findConfigFile,
  resolveProjectReferencePath,
  flattenDiagnosticMessageText,
  getPreEmitDiagnostics: (program: Program) => [
    ...program.getOptionsDiagnostics(),
    ...program.getSyntacticDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...program.getSemanticDiagnostics(),
  ],
  createScanner: (
    _target: number,
    shouldSkipTrivia: boolean,
    variant: number,
    text: string,
    _onError?: unknown,
    start?: number,
    length?: number,
  ) => createScanner(shouldSkipTrivia, variant, text, start, length),
  forEachChild: (
    node: ParentNode,
    visitNode: Parameters<ParentNode["forEachChild"]>[0],
    visitList?: Parameters<ParentNode["forEachChild"]>[1],
  ) => node.forEachChild(visitNode, visitList),
  getModifiers: (node: SyntaxNode) =>
    getModifierNodes(node, (kind) => kind !== SyntaxKind.Decorator),
  getDecorators: (node: SyntaxNode) =>
    getModifierNodes(node, (kind) => kind === SyntaxKind.Decorator),
  getJSDocType,
  getJSDocReturnType,
  isParameterPropertyDeclaration: (node: SyntaxNode, parent: ParentNode) =>
    node.kind === SyntaxKind.Parameter &&
    parent.kind === SyntaxKind.Constructor &&
    getModifierNodes(node, (kind) => PARAMETER_PROPERTY_MODIFIERS.includes(kind)) !== undefined,
  walkUpBindingElementsAndPatterns: (binding: SyntaxNode) => {
    let node = binding.parent;
    while (node?.parent?.kind === SyntaxKind.BindingElement) node = node.parent.parent;
    return node?.parent;
  },
  isExternalModule: (file: SourceFile) => file.externalModuleIndicator !== undefined,
  isStatement: (node: SyntaxNode) =>
    isStatement(Object(node)) && (node.kind !== SyntaxKind.Block || !isFunctionBody(node)),
  isExpression: (node: SyntaxNode) =>
    node.kind !== SyntaxKind.JsxExpression && isExpression(Object(node)),
  isLiteralExpression: (node: SyntaxNode) =>
    node.kind === SyntaxKind.JsxText || isLiteralExpression(Object(node)),
  isTypeNode: (node: SyntaxNode) =>
    node.kind === SyntaxKind.ExpressionWithTypeArguments || isTypeNode(Object(node)),
  isExpressionWithTypeArguments: isOneOf(SyntaxKind.ExpressionWithTypeArguments),
  isBindingElement: (node: SyntaxNode) =>
    node.kind === SyntaxKind.BindingElement && node.name !== undefined,
  // HACK: tsrs writes the hole of an array pattern as an element without a name.
  isOmittedExpression: (node: SyntaxNode) =>
    node.kind === SyntaxKind.OmittedExpression ||
    (node.kind === SyntaxKind.BindingElement && node.name === undefined),
  isClassLike: isOneOf(SyntaxKind.ClassDeclaration, SyntaxKind.ClassExpression),
  isParameter: isOneOf(SyntaxKind.Parameter),
  isStringLiteralLike: isOneOf(SyntaxKind.StringLiteral, SyntaxKind.NoSubstitutionTemplateLiteral),
  isTypeAssertionExpression: isOneOf(SyntaxKind.TypeAssertionExpression),
  isAccessor: isOneOf(SyntaxKind.GetAccessor, SyntaxKind.SetAccessor),
  isGetAccessor: isOneOf(SyntaxKind.GetAccessor),
  isSetAccessor: isOneOf(SyntaxKind.SetAccessor),
  isPropertySignature: isOneOf(SyntaxKind.PropertySignature),
  isMethodSignature: isOneOf(SyntaxKind.MethodSignature),
};

export default typescript;
