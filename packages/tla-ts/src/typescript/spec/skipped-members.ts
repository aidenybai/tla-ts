import ts from "@typescript/typescript6";
import { hasModifier, isTypeReference, skipCasts } from "../context";
import { SKIPPED_EXPORT } from "./export-lines";

export const MAX_LISTED = 10;

export const EITHER_FORMAT = new Intl.ListFormat("en", { type: "disjunction" });

const BOTH_FORMAT = new Intl.ListFormat("en");

const MOST_NAMED = 3;

export const nameSome = (names: readonly string[], count = MOST_NAMED) =>
  BOTH_FORMAT.format(
    names.length <= count ? names : [...names.slice(0, count), `${names.length - count} more`],
  );

export interface ExportedValue {
  name: string;
  symbol: ts.Symbol;
}

interface CalledExports {
  sourceFile: ts.SourceFile;
  functions: ReadonlySet<ts.Node>;
  members: ReadonlyMap<ts.Node, ReadonlySet<ts.Node>>;
}

interface Member {
  label: string;
  hasCode: boolean;
}

interface SkippedMembers {
  owner: string;
  members: string[];
  reason: string;
}

const isInProgram = (node: ts.Node) => !node.getSourceFile().isDeclarationFile;

const hasBody = (node: ts.Node) =>
  ts.isFunctionLike(node) && "body" in node && node.body !== undefined;

const getUnbuiltReason = (node: ts.ClassLikeDeclaration, sourceFile: ts.SourceFile) => {
  if (hasModifier(node, ts.SyntaxKind.AbstractKeyword)) return ": it's abstract";
  const constructor = node.members.find(ts.isConstructorDeclaration);
  if (constructor !== undefined) {
    if (hasModifier(constructor, ts.SyntaxKind.PrivateKeyword)) {
      return ": its constructor is private";
    }
    if (hasModifier(constructor, ts.SyntaxKind.ProtectedKeyword)) {
      return ": its constructor is protected";
    }
  }
  if (node.getSourceFile() !== sourceFile) return ": another file declares it";
  return ts.isClassDeclaration(node) ? "" : ": it's a class expression";
};

export const getSkippedMemberNotes = (
  checker: ts.TypeChecker,
  exported: readonly ExportedValue[],
  called: CalledExports,
): string[] => {
  const getFunctions = (type: ts.Type) => {
    const present = checker.getNonNullableType(type);
    return (present.isUnion() ? present.types : [present])
      .flatMap((member) => member.getCallSignatures())
      .flatMap((signature) => signature.getDeclaration() ?? [])
      .filter(isInProgram);
  };
  const holdsUncalled = (type: ts.Type) => {
    const functions = getFunctions(type);
    return functions.length > 0 && !functions.some((node) => called.functions.has(node));
  };
  const getOutsideOwners = (statement: ts.ClassLikeDeclaration, type: ts.Type) => {
    const base = statement.heritageClauses?.find(
      (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
    )?.types[0].expression;
    if (base === undefined) return [];
    if (checker.getTypeAtLocation(base).flags & ts.TypeFlags.Any) return [base.getText()];
    return [
      ...new Set(
        checker.getPropertiesOfType(type).flatMap((property) => {
          const declarations = property.declarations ?? [];
          return declarations.length === 0 ||
            declarations.some(isInProgram) ||
            checker.getTypeOfSymbol(property).getCallSignatures().length === 0
            ? []
            : declarations.flatMap((node) =>
                ts.isClassLike(node.parent) || ts.isInterfaceDeclaration(node.parent)
                  ? (node.parent.name?.text ?? [])
                  : [],
              );
        }),
      ),
    ];
  };
  const isAssignedFunction = (field: ts.Declaration) =>
    ts.isClassLike(field.parent) &&
    field.parent.members.some(
      (member) =>
        ts.isConstructorDeclaration(member) &&
        (member.body?.statements ?? []).some(
          (statement) =>
            ts.isExpressionStatement(statement) &&
            ts.isBinaryExpression(statement.expression) &&
            ts.isPropertyAccessExpression(statement.expression.left) &&
            statement.expression.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
            checker.getSymbolAtLocation(statement.expression.left)?.valueDeclaration === field &&
            getFunctions(checker.getTypeAtLocation(statement.expression.right)).some(hasBody),
        ),
    );
  const getMembers = (type: ts.Type, prefix: string, owner: ts.Node | undefined): Member[] =>
    checker.getPropertiesOfType(type).flatMap((property): Member[] => {
      const isCalled = (node: ts.Node) =>
        owner !== undefined && called.members.get(owner)?.has(node) === true;
      const declarations = (property.declarations ?? []).filter(isInProgram);
      const name = declarations.length === 0 ? undefined : ts.getNameOfDeclaration(declarations[0]);
      if (
        name === undefined ||
        ts.isPrivateIdentifier(name) ||
        declarations.some(
          (node) =>
            (!ts.isAccessor(node) && isCalled(node)) ||
            hasModifier(node, ts.SyntaxKind.PrivateKeyword) ||
            hasModifier(node, ts.SyntaxKind.ProtectedKeyword),
        )
      ) {
        return [];
      }
      const accessors = declarations.filter(ts.isAccessor);
      if (accessors.length > 0) {
        return accessors
          .filter((node) => !isCalled(node))
          .map((node) => ({
            label: `${prefix}${ts.isGetAccessor(node) ? "get" : "set"} ${name.getText()}`,
            hasCode: node.body !== undefined,
          }));
      }
      if (!holdsUncalled(checker.getTypeOfSymbol(property))) return [];
      const isField = declarations.some(
        (node) =>
          ts.isParameter(node) ||
          (ts.isPropertyDeclaration(node) && node.initializer === undefined),
      );
      return isField && !declarations.some((node) => isAssignedFunction(node))
        ? []
        : [
            {
              label: `${prefix}${name.getText()}`,
              hasCode:
                isField ||
                declarations.some(
                  (node) =>
                    hasBody(node) ||
                    ts.isPropertyDeclaration(node) ||
                    ts.isPropertyAssignment(node) ||
                    ts.isShorthandPropertyAssignment(node) ||
                    ts.isPropertyAccessExpression(node),
                ),
            },
          ];
    });
  const listed: SkippedMembers[] = [];
  const unlisted: string[] = [];
  const notes: string[] = [];
  const read = new Set<ts.Symbol>();
  for (const value of exported) {
    const symbol =
      (value.symbol.flags & ts.SymbolFlags.Alias) === 0
        ? value.symbol
        : checker.getAliasedSymbol(value.symbol);
    const declaration = symbol.valueDeclaration;
    if (read.has(symbol) || declaration === undefined || !isInProgram(declaration)) continue;
    read.add(symbol);
    const written = ts.isVariableDeclaration(declaration)
      ? declaration.initializer
      : ts.isExportAssignment(declaration)
        ? declaration.expression
        : undefined;
    const expression = written && skipCasts(written);
    const isDeclared = ts.isVariableDeclaration(declaration) && declaration.type !== undefined;
    const type =
      expression === undefined || (isDeclared && ts.isCallExpression(expression))
        ? checker.getTypeOfSymbol(symbol)
        : checker.getTypeAtLocation(expression);
    const elements =
      isTypeReference(type) &&
      (checker.isArrayType(type) ||
        checker.isTupleType(type) ||
        type.symbol?.name === "Map" ||
        type.symbol?.name === "Set")
        ? checker.getTypeArguments(type)
        : [];
    if (elements.length > 0) {
      if (elements.some(holdsUncalled)) {
        notes.push(`${SKIPPED_EXPORT}function in ${value.name}`);
      }
      continue;
    }
    const construct = type.getConstructSignatures().at(0);
    const classNode =
      construct === undefined
        ? undefined
        : [declaration, type.symbol?.valueDeclaration].find(
            (node) => node !== undefined && ts.isClassLike(node),
          );
    const outsideOwners =
      construct === undefined || classNode === undefined
        ? []
        : getOutsideOwners(classNode, construct.getReturnType());
    if (outsideOwners.length > 0) {
      notes.push(
        `${SKIPPED_EXPORT}method that ${value.name} inherits from ${EITHER_FORMAT.format(outsideOwners)}`,
      );
    }
    const instanceMembers =
      construct === undefined || classNode === undefined
        ? []
        : getMembers(construct.getReturnType(), "", classNode);
    const members =
      classNode === undefined
        ? getMembers(type, "", undefined)
        : [...instanceMembers, ...getMembers(type, "static ", classNode)];
    if (members.length === 0) continue;
    const isBuilt = classNode !== undefined && (called.members.get(classNode)?.size ?? 0) > 0;
    if (isBuilt || members.some((member) => member.hasCode)) {
      listed.push({
        owner: (isBuilt ? classNode?.name?.text : undefined) ?? value.name,
        members: [...new Set(members.map((member) => member.label))],
        reason:
          classNode === undefined || (isBuilt && instanceMembers.length === 0)
            ? ""
            : getUnbuiltReason(classNode, called.sourceFile),
      });
    } else {
      unlisted.push(value.name);
    }
  }
  return [
    ...(listed.length > MAX_LISTED
      ? [
          `tla-ts calls none of these members of ${listed.length} exports: ${listed.map((entry) => `${entry.owner} (${entry.members.join(", ")})`).join(", ")}`,
        ]
      : listed.map(
          (entry) =>
            `${SKIPPED_EXPORT}${EITHER_FORMAT.format(entry.members)} of ${entry.owner}${entry.reason}`,
        )),
    ...notes,
    ...(unlisted.length === 0
      ? []
      : [
          `${SKIPPED_EXPORT}method of ${unlisted.length > MAX_LISTED ? `${unlisted.length} exported values, such as ${BOTH_FORMAT.format(unlisted.slice(0, 3))}` : EITHER_FORMAT.format(unlisted)}`,
        ]),
  ];
};
