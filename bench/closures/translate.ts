import ts from "../../packages/tla-ts/node_modules/@typescript/typescript6";
import { BINARY } from "./ops";
type Frame = any[];
type Ev = (f: Frame) => any;
type St = (f: Frame) => number;
const K = ts.SyntaxKind;
const NORMAL = 0, BREAK = 1, CONTINUE = 2, RETURN = 3;
interface Fn { parent?: Fn; scopes: Map<string, number>[]; size: number; labels: string[] }
type Node = { e: Ev; k: "c" | "l" | "o" | "e"; v?: any };
class Unsupported extends Error {}
const lookup = (fn: Fn, name: string) => {
  let depth = 0;
  for (let at: Fn | undefined = fn; at; at = at.parent, depth++)
    for (let i = at.scopes.length - 1; i >= 0; i--) { const slot = at.scopes[i].get(name); if (slot !== undefined) return { depth, slot }; }
  return undefined;
};
const declare = (fn: Fn, name: string) => { const slot = fn.size++; fn.scopes.at(-1)!.set(name, slot); return slot; };
const read = (depth: number, s: number): Ev =>
  depth === 0 ? (f) => f[s] : depth === 1 ? (f) => f[0][s] : depth === 2 ? (f) => f[0][0][s] : (f) => { let g = f; for (let i = 0; i < depth; i++) g = g[0]; return g[s]; };
const write = (depth: number, s: number, r: Ev): Ev =>
  depth === 0 ? (f) => (f[s] = r(f)) : depth === 1 ? (f) => (f[0][s] = r(f)) : (f) => { let g = f; for (let i = 0; i < depth; i++) g = g[0]; return (g[s] = r(f)); };
const c = (v: any): Node => ({ e: () => v, k: "c", v });
const GLOBALS: Record<string, any> = { Math, Int32Array, Uint8Array, Map, Set, Array, Number, undefined, Infinity };
const bin = (op: string, l: Node, r: Node): Node => {
  const t = BINARY[op];
  if (!t) throw new Unsupported(op);
  const key = l.k + r.k;
  if (key === "cc") return c(t.ee(l.e, r.e, 0, 0)([]));
  const pick = t[key] ?? (r.k === "c" ? t.ec : r.k === "l" ? t.el : l.k === "l" ? t.le : t.ee);
  return { e: pick(l.e, r.e, l.v, r.v), k: "e" };
};
const index = (o: Node, i: Node): Node => {
  const oe = o.e, ie = i.e, ov = o.v, iv = i.v;
  if (o.k === "l" && i.k === "l") return { k: "e", e: (f) => f[ov][f[iv]] };
  if (o.k === "l" && i.k === "c") return { k: "e", e: (f) => f[ov][iv] };
  if (o.k === "l") return { k: "e", e: (f) => f[ov][ie(f)] };
  if (o.k === "o" && i.k === "l") return { k: "e", e: (f) => f[0][ov][f[iv]] };
  if (o.k === "o") return { k: "e", e: (f) => f[0][ov][ie(f)] };
  return { k: "e", e: (f) => oe(f)[ie(f)] };
};
const expr = (fn: Fn, n: any): Node => {
  switch (n.kind) {
    case K.ParenthesizedExpression: return expr(fn, n.expression);
    case K.NumericLiteral: return c(Number(n.text));
    case K.StringLiteral: return c(n.text);
    case K.TrueKeyword: return c(true);
    case K.FalseKeyword: return c(false);
    case K.NullKeyword: return c(null);
    case K.Identifier: {
      const at = lookup(fn, n.text);
      if (!at) { if (n.text in GLOBALS) return c(GLOBALS[n.text]); throw new Unsupported(n.text); }
      return { e: read(at.depth, at.slot), k: at.depth === 0 ? "l" : at.depth === 1 ? "o" : "e", v: at.slot };
    }
    case K.ElementAccessExpression: return index(expr(fn, n.expression), expr(fn, n.argumentExpression));
    case K.PropertyAccessExpression: { const o = expr(fn, n.expression), p = n.name.text; if (o.k === "c") return c(o.v[p]); const oe = o.e; if (p === "length") return { k: "e", e: (f) => oe(f).length }; return { k: "e", e: (f) => oe(f)[p] }; }
    case K.ConditionalExpression: { const a = expr(fn, n.condition).e, b = expr(fn, n.whenTrue).e, d = expr(fn, n.whenFalse).e; return { k: "e", e: (f) => (a(f) ? b(f) : d(f)) }; }
    case K.PrefixUnaryExpression: {
      if (n.operator === K.PlusPlusToken || n.operator === K.MinusMinusToken) return assign(fn, n.operand, bin(n.operator === K.PlusPlusToken ? "+" : "-", expr(fn, n.operand), c(1)));
      const a = expr(fn, n.operand); const e = a.e;
      if (a.k === "c" && n.operator === K.MinusToken) return c(-a.v);
      if (n.operator === K.ExclamationToken) return { k: "e", e: (f) => !e(f) };
      if (n.operator === K.MinusToken) return { k: "e", e: (f) => -e(f) };
      if (n.operator === K.TildeToken) return { k: "e", e: (f) => ~e(f) };
      return { k: "e", e: (f) => +e(f) };
    }
    case K.PostfixUnaryExpression: {
      const step = n.operator === K.PlusPlusToken ? 1 : -1;
      const at = n.operand.kind === K.Identifier ? lookup(fn, n.operand.text) : undefined;
      if (!at) throw new Unsupported("postfix"); const s = at.slot;
      if (at.depth === 0) return { k: "e", e: (f) => { const v = f[s]; f[s] = v + step; return v; } };
      if (at.depth === 1) return { k: "e", e: (f) => { const g = f[0], v = g[s]; g[s] = v + step; return v; } };
      throw new Unsupported("postfix depth");
    }
    case K.NewExpression: { const o = expr(fn, n.expression).e, as = (n.arguments ?? []).map((a: any) => expr(fn, a).e); return { k: "e", e: (f) => new (o(f))(...as.map((a: Ev) => a(f))) }; }
    case K.ArrayLiteralExpression: { const as: Ev[] = n.elements.map((a: any) => expr(fn, a).e); return { k: "e", e: (f) => as.map((a) => a(f)) }; }
    case K.ArrowFunction: case K.FunctionExpression: return { k: "e", e: func(fn, n) };
    case K.CallExpression: return call(fn, n);
    case K.BinaryExpression: {
      const op = ts.tokenToString(n.operatorToken.kind)!;
      if (op === "=") return assign(fn, n.left, expr(fn, n.right));
      if (op === "&&" || op === "||") { const l = expr(fn, n.left).e, r = expr(fn, n.right).e; return { k: "e", e: op === "&&" ? (f) => l(f) && r(f) : (f) => l(f) || r(f) }; }
      if (op === ",") { const l = expr(fn, n.left).e, r = expr(fn, n.right).e; return { k: "e", e: (f) => (l(f), r(f)) }; }
      if (op.endsWith("=") && !["==", "===", "!=", "!==", "<=", ">="].includes(op)) return assign(fn, n.left, bin(op.slice(0, -1), expr(fn, n.left), expr(fn, n.right)));
      return bin(op, expr(fn, n.left), expr(fn, n.right));
    }
  }
  throw new Unsupported(K[n.kind]);
};
const assign = (fn: Fn, target: any, value: Node): Node => {
  if (target.kind === K.Identifier) { const at = lookup(fn, target.text); if (!at) throw new Unsupported(target.text); return { k: "e", e: write(at.depth, at.slot, value.e) }; }
  if (target.kind === K.ElementAccessExpression) {
    const o = expr(fn, target.expression), i = expr(fn, target.argumentExpression), r = value.e, oe = o.e, ie = i.e, ov = o.v;
    if (o.k === "l") return { k: "e", e: (f) => (f[ov][ie(f)] = r(f)) };
    if (o.k === "o") return { k: "e", e: (f) => (f[0][ov][ie(f)] = r(f)) };
    return { k: "e", e: (f) => (oe(f)[ie(f)] = r(f)) };
  }
  if (target.kind === K.PropertyAccessExpression) { const o = expr(fn, target.expression).e, p = target.name.text, r = value.e; return { k: "e", e: (f) => (o(f)[p] = r(f)) }; }
  throw new Unsupported("assign");
};
const call = (fn: Fn, n: any): Node => {
  const as: Ev[] = n.arguments.map((a: any) => expr(fn, a).e);
  const [a, b, d, g] = as;
  if (n.expression.kind === K.PropertyAccessExpression) {
    const p = n.expression.name.text, o = expr(fn, n.expression.expression);
    if (o.k === "c" && o.v === Math && p === "imul") return { k: "e", e: (f) => Math.imul(a(f), b(f)) };
    const oe = o.e;
    if (as.length === 1) return { k: "e", e: (f) => oe(f)[p](a(f)) };
    if (as.length === 2) return { k: "e", e: (f) => oe(f)[p](a(f), b(f)) };
    return { k: "e", e: (f) => oe(f)[p](...as.map((x) => x(f))) };
  }
  const t = expr(fn, n.expression).e;
  if (as.length === 0) return { k: "e", e: (f) => t(f)() };
  if (as.length === 1) return { k: "e", e: (f) => t(f)(a(f)) };
  if (as.length === 2) return { k: "e", e: (f) => t(f)(a(f), b(f)) };
  if (as.length === 3) return { k: "e", e: (f) => t(f)(a(f), b(f), d(f)) };
  if (as.length === 4) return { k: "e", e: (f) => t(f)(a(f), b(f), d(f), g(f)) };
  return { k: "e", e: (f) => t(f)(...as.map((x) => x(f))) };
};
const func = (parent: Fn | undefined, n: any): Ev => {
  const fn: Fn = { parent, scopes: [new Map()], size: 2, labels: [] };
  const count = n.parameters.length;
  for (const p of n.parameters) declare(fn, p.name.text);
  const hasBlock = n.body.kind === K.Block;
  const value = hasBlock ? undefined : expr(fn, n.body).e;
  const body = hasBlock ? block(fn, n.body.statements) : undefined;
  const size = fn.size;
  if (value) {
    if (count === 1) return (up) => (x: any) => { const f = new Array(size); f[0] = up; f[2] = x; return value(f); };
    return (up) => (...xs: any[]) => { const f = new Array(size); f[0] = up; for (let i = 0; i < count; i++) f[i + 2] = xs[i]; return value(f); };
  }
  const run = body!;
  if (count === 0) return (up) => () => { const f = new Array(size); f[0] = up; run(f); return f[1]; };
  if (count === 1) return (up) => (x: any) => { const f = new Array(size); f[0] = up; f[2] = x; run(f); return f[1]; };
  if (count === 2) return (up) => (x: any, y: any) => { const f = new Array(size); f[0] = up; f[2] = x; f[3] = y; run(f); return f[1]; };
  return (up) => (...xs: any[]) => { const f = new Array(size); f[0] = up; for (let i = 0; i < count; i++) f[i + 2] = xs[i]; run(f); return f[1]; };
};
const sequence = (list: St[]): St => {
  if (list.length === 0) return () => NORMAL;
  if (list.length === 1) return list[0];
  if (list.length === 2) { const [a, b] = list; return (f) => a(f) || b(f); }
  if (list.length === 3) { const [a, b, d] = list; return (f) => a(f) || b(f) || d(f); }
  if (list.length === 4) { const [a, b, d, g] = list; return (f) => a(f) || b(f) || d(f) || g(f); }
  const head = sequence(list.slice(0, 4)), rest = sequence(list.slice(4));
  return (f) => head(f) || rest(f);
};
const block = (fn: Fn, statements: any): St => {
  fn.scopes.push(new Map());
  const list = Array.from(statements, (s: any) => stmt(fn, s));
  fn.scopes.pop();
  return sequence(list);
};
const declarations = (fn: Fn, list: any): St => sequence(list.declarations.map((d: any): St => {
  if (!d.initializer) { const s = declare(fn, d.name.text); return (f) => { f[s] = undefined; return NORMAL; }; }
  const isFunction = d.initializer.kind === K.ArrowFunction;
  const early = isFunction ? declare(fn, d.name.text) : -1;
  const v = expr(fn, d.initializer).e; const s = isFunction ? early : declare(fn, d.name.text);
  return (f) => { f[s] = v(f); return NORMAL; };
}));
const loop = (fn: Fn, test: Ev | undefined, body: St, step: Ev | undefined, own: number): St => (f) => {
  while (test === undefined || test(f)) {
    const r = body(f);
    if (r !== NORMAL && r !== CONTINUE && r !== own + 1) { if (r === BREAK) break; return r; }
    if (step) step(f);
  }
  return NORMAL;
};
const labelCode = (fn: Fn, name: string) => { const i = fn.labels.lastIndexOf(name); if (i < 0) throw new Unsupported("label"); return 4 + i * 2; };
const stmt = (fn: Fn, n: any, own = -9): St => {
  switch (n.kind) {
    case K.ExpressionStatement: { const e = expr(fn, n.expression).e; return (f) => { e(f); return NORMAL; }; }
    case K.VariableStatement: return declarations(fn, n.declarationList);
    case K.Block: return block(fn, n.statements);
    case K.EmptyStatement: return () => NORMAL;
    case K.IfStatement: {
      const t = expr(fn, n.expression).e, a = stmt(fn, n.thenStatement), b = n.elseStatement && stmt(fn, n.elseStatement);
      return b ? (f) => (t(f) ? a(f) : b(f)) : (f) => (t(f) ? a(f) : NORMAL);
    }
    case K.ReturnStatement: { if (!n.expression) return () => RETURN; const e = expr(fn, n.expression).e; return (f) => { f[1] = e(f); return RETURN; }; }
    case K.BreakStatement: { const r = n.label ? labelCode(fn, n.label.text) : BREAK; return () => r; }
    case K.ContinueStatement: { const r = n.label ? labelCode(fn, n.label.text) + 1 : CONTINUE; return () => r; }
    case K.LabeledStatement: { fn.labels.push(n.label.text); const r = labelCode(fn, n.label.text); const s = stmt(fn, n.statement, r); fn.labels.pop(); return (f) => { const v = s(f); return v === r ? NORMAL : v; }; }
    case K.WhileStatement: return loop(fn, expr(fn, n.expression).e, stmt(fn, n.statement), undefined, own);
    case K.DoStatement: { const t = expr(fn, n.expression).e, b = stmt(fn, n.statement), rest = loop(fn, t, b, undefined, own); return (f) => { const r = b(f); if (r !== NORMAL && r !== CONTINUE) return r === BREAK ? NORMAL : r; return rest(f); }; }
    case K.ForStatement: {
      fn.scopes.push(new Map());
      const init: St = !n.initializer ? () => NORMAL : n.initializer.kind === K.VariableDeclarationList ? declarations(fn, n.initializer) : ((e) => (f: Frame) => { e(f); return NORMAL; })(expr(fn, n.initializer).e);
      const run = loop(fn, n.condition && expr(fn, n.condition).e, stmt(fn, n.statement), n.incrementor && expr(fn, n.incrementor).e, own);
      fn.scopes.pop();
      return (f) => { init(f); return run(f); };
    }
  }
  throw new Unsupported(K[n.kind]);
};
export const translate = (parameters: string, source: string): ((...inputs: any[]) => any) => {
  const file: any = ts.createSourceFile("unit.js", `(function(${parameters}){${source}})`, ts.ScriptTarget.ESNext, false, ts.ScriptKind.JS);
  return func(undefined, file.statements[0].expression.expression)([]) as any;
};
