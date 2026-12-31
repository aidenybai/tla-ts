// A scope resolver that reads only the tree: which declaration does an identifier name, without a checker?
export const createLexical = (ts) => {
  const SK = ts.SyntaxKind; const tables = new Map();
  const bindNames = (name, add) => { if (name === undefined) return; if (name.kind === SK.Identifier) add(name.text, name.parent); else for (const element of name.elements ?? []) if (element.kind === SK.BindingElement) bindNames(element.name, add); };
  const isFunction = (node) => ts.isFunctionLike(node);
  const build = (scope) => {
    const table = new Map(); const add = (name, declaration) => { const list = table.get(name); if (list === undefined) table.set(name, [declaration]); else list.push(declaration); };
    const hoist = (node) => { if (node !== scope && (isFunction(node) || node.kind === SK.ClassStaticBlockDeclaration)) return; if (node.kind === SK.VariableDeclarationList && (node.flags & ts.NodeFlags.BlockScoped) === 0) for (const declaration of node.declarations) bindNames(declaration.name, add); ts.forEachChild(node, hoist); };
    const addStatement = (statement) => {
      if (statement.kind === SK.VariableStatement && (statement.declarationList.flags & ts.NodeFlags.BlockScoped) !== 0) for (const declaration of statement.declarationList.declarations) bindNames(declaration.name, add);
      else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement)) && statement.name?.kind === SK.Identifier) add(statement.name.text, statement);
      else if (statement.kind === SK.ImportDeclaration) { const clause = statement.importClause; if (clause?.name) add(clause.name.text, clause); const bindings = clause?.namedBindings; if (bindings?.kind === SK.NamespaceImport) add(bindings.name.text, bindings); else for (const element of bindings?.elements ?? []) add(element.name.text, element); }
    };
    if (isFunction(scope)) { for (const parameter of scope.parameters ?? []) bindNames(parameter.name, add); for (const parameter of scope.typeParameters ?? []) add(parameter.name.text, parameter); if (scope.name?.kind === SK.Identifier && scope.kind === SK.FunctionExpression) add(scope.name.text, scope); if (scope.body) hoist(scope.body); }
    if (scope.kind === SK.SourceFile) hoist(scope);
    if (scope.statements !== undefined) for (const statement of scope.statements) addStatement(statement);
    if (scope.kind === SK.CaseBlock) for (const clause of scope.clauses) for (const statement of clause.statements) addStatement(statement);
    if (scope.initializer?.kind === SK.VariableDeclarationList && (scope.initializer.flags & ts.NodeFlags.BlockScoped) !== 0) for (const declaration of scope.initializer.declarations) bindNames(declaration.name, add);
    if (scope.kind === SK.CatchClause && scope.variableDeclaration) bindNames(scope.variableDeclaration.name, add);
    if (ts.isClassLike(scope)) { if (scope.name) add(scope.name.text, scope); for (const parameter of scope.typeParameters ?? []) add(parameter.name.text, parameter); }
    if ((scope.kind === SK.InterfaceDeclaration || scope.kind === SK.TypeAliasDeclaration)) for (const parameter of scope.typeParameters ?? []) add(parameter.name.text, parameter);
    return table;
  };
  // Returns { kind: "declared" | "global" | "needs types", declarations }.
  return (node) => {
    if (node.kind !== SK.Identifier) return { kind: "needs types" }; const parent = node.parent;
    if (parent.name === node && (ts.isVariableDeclaration(parent) || ts.isFunctionLike(parent) || ts.isClassLike(parent) || parent.kind === SK.Parameter || parent.kind === SK.BindingElement || parent.kind === SK.ImportSpecifier || parent.kind === SK.ImportClause || parent.kind === SK.NamespaceImport || ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent) || parent.kind === SK.PropertySignature || parent.kind === SK.PropertyDeclaration || parent.kind === SK.PropertyAssignment || parent.kind === SK.TypeParameter || parent.kind === SK.EnumMember)) return { kind: "declared", declarations: [parent] };
    if ((parent.kind === SK.PropertyAccessExpression && parent.name === node) || (parent.kind === SK.QualifiedName && parent.right === node) || (parent.kind === SK.BindingElement && parent.propertyName === node) || parent.kind === SK.ExportSpecifier || parent.kind === SK.ShorthandPropertyAssignment || parent.kind === SK.JsxAttribute || parent.kind === SK.ImportSpecifier) return { kind: "needs types" };
    for (let scope = parent; scope !== undefined; scope = scope.parent) { let table = tables.get(scope); if (table === undefined) tables.set(scope, (table = build(scope))); const found = table.get(node.text); if (found !== undefined) return { kind: "declared", declarations: found }; }
    return { kind: "global" };
  };
};
