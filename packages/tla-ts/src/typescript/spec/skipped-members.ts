import ts from "@typescript/typescript6";
import { hasModifier, isTypeReference, skipCasts } from "../context";
import { getWritten, isInProgram, resolveAlias, type ExportKinds } from "./export-kinds";
import {
  BOTH_FORMAT,
  EITHER_FORMAT,
  getPackageLines,
  isLongList,
  joinNames,
  SKIPPED_EXPORT,
} from "./export-lines";
import type { ReachTest } from "./reached-exports";

export interface ExportedValue {
  name: string;
  symbol: ts.Symbol;
}

interface CalledExports {
  sourceFile: ts.SourceFile;
  functions: ReadonlySet<ts.Node>;
  members: ReadonlyMap<ts.Node, ReadonlySet<ts.Node>>;
  kinds: ExportKinds;
  getSymbol: (node: ts.Node) => ts.Symbol | undefined;
}

interface FoundMembers {
  names: readonly string[];
  getNotes: (isReached: ReachTest) => string[];
}

interface Member {
  label: string;
  hasCode: boolean;
}

type OutsideKind = "effect" | "layer" | "function" | "package";

const HELD_LINES = {
  effect: "tla-ts runs no Effect in ",
  layer: "tla-ts builds no Layer in ",
  function: `${SKIPPED_EXPORT}function in `,
};

interface HeldValues {
  name: string;
  kind: keyof typeof HELD_LINES;
  declaration: ts.Declaration;
}

interface OutsideMember {
  owner: string;
  name: string;
  label: string;
  kind: OutsideKind;
  declarations: readonly ts.Declaration[];
}

interface SkippedMembers {
  owner: string;
  members: string[];
  reason: string;
}

const isField = (node: ts.Node) =>
  ts.isParameter(node) || (ts.isPropertyDeclaration(node) && node.initializer === undefined);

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

export const findSkippedMembers = (
  checker: ts.TypeChecker,
  exported: readonly ExportedValue[],
  called: CalledExports,
): FoundMembers => {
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
  const exportedDeclarations = new Set(
    exported.flatMap((value) => resolveAlias(checker, value.symbol).declarations ?? []),
  );
  const isExported = (written: ts.Expression): boolean => {
    const node = skipCasts(written);
    if (ts.isArrayLiteralExpression(node)) return node.elements.every(isExported);
    const symbol = ts.isIdentifier(node) ? called.getSymbol(node) : undefined;
    return (
      symbol !== undefined &&
      resolveAlias(checker, symbol).declarations?.some((found) =>
        exportedDeclarations.has(found),
      ) === true
    );
  };
  const getOutsideKind = (type: ts.Type, declaration: ts.Declaration) => {
    if (getFunctions(type).length > 0 || type.getConstructSignatures().length > 0) return undefined;
    const written = getWritten(declaration);
    if (written === undefined ? isField(declaration) : isExported(written)) return undefined;
    const kind = called.kinds.getKind(type, declaration)?.kind;
    if (kind === "effect function" || kind === "function") {
      return written === undefined ? undefined : "function";
    }
    return kind === "any" ? undefined : kind;
  };
  const outside: OutsideMember[] = [];
  const held: HeldValues[] = [];
  const getMembers = (
    ownerType: ts.Type,
    prefix: string,
    owner: ts.Node | undefined,
    ownerName: string,
  ): Member[] =>
    checker.getPropertiesOfType(ownerType).flatMap((property): Member[] => {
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
      const type = checker.getTypeOfSymbol(property);
      if (!holdsUncalled(type)) {
        const kind = getOutsideKind(type, declarations[0]);
        if (kind !== undefined) {
          outside.push({
            owner: ownerName,
            name: name.getText(),
            label: `${prefix}${name.getText()}`,
            kind,
            declarations,
          });
        }
        return [];
      }
      const hasOnlyType = declarations.some(isField);
      return hasOnlyType && !declarations.some((node) => isAssignedFunction(node))
        ? []
        : [
            {
              label: `${prefix}${name.getText()}`,
              hasCode:
                hasOnlyType ||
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
    const symbol = resolveAlias(checker, value.symbol);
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
      const kinds = new Set(elements.map((element) => getOutsideKind(element, declaration)));
      for (const kind of kinds) {
        if (kind !== undefined && kind !== "package") {
          held.push({ name: value.name, kind, declaration });
        }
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
        : getMembers(construct.getReturnType(), "", classNode, value.name);
    const members =
      classNode === undefined
        ? getMembers(type, "", undefined, value.name)
        : [...instanceMembers, ...getMembers(type, "static ", classNode, value.name)];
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
  const getNotes = (isReached: ReachTest) => {
    const uncalled = outside.filter((member) => !isReached(member.kind, member.declarations));
    const listOutside = (
      kind: OutsideKind,
      printOne: (labels: string, owner: string, isSingle: boolean) => string,
      printAll: (members: string, owners: number) => string,
    ) => {
      const owners = [
        ...Map.groupBy(
          uncalled.filter((member) => member.kind === kind),
          (member) => member.owner,
        ),
      ].map((entry) => ({
        owner: entry[0],
        labels: [...new Set(entry[1].map((member) => member.label))],
      }));
      return isLongList(owners)
        ? [
            printAll(
              joinNames(owners.map((entry) => `${entry.owner} (${entry.labels.join(", ")})`)),
              owners.length,
            ),
          ]
        : owners.map((entry) =>
            printOne(EITHER_FORMAT.format(entry.labels), entry.owner, entry.labels.length === 1),
          );
    };
    return [
      ...listOutside(
        "effect",
        (labels, owner, isSingle) =>
          `tla-ts runs no ${labels} of ${owner}: ${isSingle ? "it is an Effect" : "they are Effects"}`,
        (members, owners) => `tla-ts runs none of these Effects of ${owners} exports: ${members}`,
      ),
      ...listOutside(
        "layer",
        (labels, owner, isSingle) =>
          `tla-ts builds no ${labels} of ${owner}: ${isSingle ? "it is a Layer" : "they are Layers"}`,
        (members, owners) => `tla-ts builds none of these Layers of ${owners} exports: ${members}`,
      ),
      ...listOutside(
        "function",
        (labels, owner, isSingle) =>
          `${SKIPPED_EXPORT}${labels} of ${owner}: it doesn't see ${isSingle ? "its" : "their"} code`,
        (members, owners) =>
          `tla-ts calls none of these members of ${owners} exports, whose code it doesn't see: ${members}`,
      ),
      ...getPackageLines(
        uncalled
          .filter((member) => member.kind === "package")
          .map((member) => `${member.owner}.${member.name}`),
      ),
      ...held
        .filter((value) => !isReached(value.kind, [value.declaration]))
        .map((value) => `${HELD_LINES[value.kind]}${value.name}`),
      ...(isLongList(listed)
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
            `${SKIPPED_EXPORT}method of ${isLongList(unlisted) ? `${unlisted.length} exported values, such as ${BOTH_FORMAT.format(unlisted.slice(0, 3))}` : EITHER_FORMAT.format(unlisted)}`,
          ]),
    ];
  };
  return { names: outside.map((member) => member.name), getNotes };
};
