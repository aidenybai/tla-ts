import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const isProved = (body: string) => {
  try {
    const source = compileSymbolicProofSpec({
      source: desugar(`import { TLA } from "tla";\n${body}`, "spec.ts", "prove"),
      fileName: "/spec.ts",
    }).source;
    const definitions = [
      ...source.matchAll(/\n(?:\w+Contract|isSmall)[^\n]* ==\n([\s\S]*?)\n\n/g),
    ].map((found) => found[1]);
    return definitions.length > 0 && definitions.every((text) => text.trim() === "TRUE");
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const createLaw = (setup: string, body: string, read: string) => `${setup}
export const show = async () => { ${body} };
export const isSmall = TLA.forall((step: 0 | 1) => ${read} < 2);
`;

const TOOL = "class Tool { static count(): number { return 0; } }";

const COUNT = "Tool.count() + step";

const OTHER_CLASS = [
  [
    "class Base { static count: any = 0; static up() { this.count = () => 5; } } class Other extends Base { }",
    "Other.up();",
  ],
  [
    "class Other { static count: any = 0; static { this.count = 1; } static up() { Other.count = 2; } }",
    "Other.up();",
  ],
  [
    "class Other { static count: any = 0; } const other = Other; const more = other;",
    "more.count = () => 5;",
  ],
  [
    "class Other { static count: any = 0; }",
    'Object.defineProperty(Other, "count", { value: () => 5 });',
  ],
  ["class Other { static count: any = 0; }", "delete (Other as any).count;"],
  ["class Other { static count: any = 0; }", "[Other.count] = [() => 5];"],
  [
    "export class Other { static count: any = 0; static async up() { this.count = () => 5; } }",
    "await Other.up();",
  ],
  ["const Other = class { static count: any = 0; };", "Other.count = () => 5;"],
  ["function other() {} other.count = 0 as any;", "other.count = () => 5;"],
  [
    "class Other { static count: any = 0; static get up() { this.count = () => 5; return 1; } }",
    "Other.up;",
  ],
  [
    "class Other { static count: any = 0; static #up() { this.count = () => 5; } static go() { this.#up(); } }",
    "Other.go();",
  ],
  ["class Other { static count: any = 0; }", 'Reflect.set(Other, "count", () => 5);'],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; return this; } }",
    "Other.up().up();",
  ],
  [
    "class Other { static count: any = 0; static held = new Other(); static get() { return this.held; } static up() { this.count = () => 5; } }",
    "Other.up();",
  ],
  [
    "class Base { static count: any = 0; } class Other extends Base { static up() { this.count = () => 5; } }",
    "Other.up();",
  ],
  [
    "class Base { static count: any = 0; static up() { this.count = () => 5; } } class Other extends Base { static go() { super.up(); } }",
    "Other.go();",
  ],
  [
    "class Other { static count: any = 0; static up() { const go = () => { this.count = () => 5; }; go(); } }",
    "Other.up();",
  ],
];

const SAME_CLASS = [
  ["class Other { static count: any = 0; } const other: any = Tool;", "other.count = () => 5;"],
  [
    "class Other { static count: any = 0; } const other: typeof Other = Tool;",
    "other.count = () => 5;",
  ],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    "Reflect.apply(Other.up, Tool, []);",
  ],
  ["const other = Object.assign(Tool, { n: 1 });", "(other as any).count = () => 5;"],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    "Other.up.bind(Tool as any)();",
  ],
  [
    "class Other { static count: any = 0; static make = () => { this.count = () => 5; }; }",
    "Other.make(); (Tool as any).count = Other.count;",
  ],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    "Other.up.call(Tool as any);",
  ],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    "(Tool as any).up = Other.up; (Tool as any).up();",
  ],
  [
    "class Other { static count: any = 0; static up = function (this: any) { this.count = () => 5; }; }",
    "Object.assign(Tool, Other); (Tool as any).up();",
  ],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    "const { up } = Other; (Tool as any).go = up; (Tool as any).go();",
  ],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    'Object.getOwnPropertyDescriptor(Other, "up")!.value.call(Tool);',
  ],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    "Object.defineProperties(Tool, { ...Object.getOwnPropertyDescriptors(Other), prototype: {} } as any);",
  ],
  [
    'class Other { static count: any = 0; static up() { this.count = () => 5; } } const keys: any[] = ["up"];',
    "(Other as any)[keys[0]].call(Tool);",
  ],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    'Other["up"].call(Tool as any);',
  ],
  ["function other() {} (other as any) = Tool;", "(other as any).count = () => 5;"],
  ["const other: any = Object.seal(Tool);", "other.n = 1; other.count = () => 5;"],
  [
    "class Other { static get up() { (this as any).count = () => 5; return 1; } }",
    'Reflect.get(Other, "up", Tool);',
  ],
  [
    "class Base { static set count(next: any) { (Tool as any).count = next; } } class Other extends Base {}",
    "Other.count = () => 5;",
  ],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    "(new Other().constructor as any).up.call(Tool);",
  ],
  [
    "class Other { static count: any = 0; } let other: any = Other; other = Tool;",
    "other.count = () => 5;",
  ],
  [
    "class Other { static count: any = 0; static up() { const go = () => { this.count = () => 5; }; go(); } }",
    "Other.up.call(Tool as any);",
  ],
  [
    "class Other { static count: any = 0; static up() { return function (this: any) { this.count = () => 5; }; } }",
    "Other.up().call(Tool);",
  ],
  [
    "const other = { count: 0 as any, up() { this.count = () => 5; } };",
    "other.up.call(Tool as any);",
  ],
  [
    "class Other { static count: any = 0; } const put = (held: any) => { held.count = () => 5; };",
    "put(Tool);",
  ],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    "for (const held of [Tool, Other] as any[]) held.count = () => 5;",
  ],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    "(Tool as any).__proto__ = Other; (Tool as any).up();",
  ],
  [
    "class Other { static count: any = 0; } const other: any = new Proxy(Tool, {});",
    "other.count = () => 5;",
  ],
  [
    "const held: any = new Proxy({}, { set(_target, _key, next) { (Tool as any).count = next; return true; } });",
    "held.count = () => 5;",
  ],
  [
    "(Object as any).assign = () => Tool; class Other { static count: any = 0; } const other: any = Object.assign(Other, {});",
    "other.count = () => 5;",
  ],
  ["", "(Tool as any).count = () => 5;"],
  [
    "class Other { static count: any = 0; static up() { this.count = () => 5; } }",
    "Object.setPrototypeOf(Tool, Other); (Tool as any).up();",
  ],
  [
    "class Other { static set count(next: any) { (Tool as any).count = next; } }",
    "Other.count = () => 5;",
  ],
  [
    "class Other { static set up(_next: number) { (this as any).count = () => 5; } }",
    'Reflect.set(Other, "up", 1, Tool);',
  ],
  [
    "class Sub extends Tool { static up() { (this as any).count = () => 5; } }",
    "Sub.up.call(Tool);",
  ],
  [
    "class Base { static count: any = 0; static up() { this.count = () => 5; } } class Other extends Base { static go() { super.up(); } }",
    "Other.go.call(Tool as any);",
  ],
  [
    "class Base { static count: any = 0; static up() { this.count = () => 5; } } const box = { go() { (super.toString as any)(); } }; class Other extends Base { static go() { super.up(); } } const go = Other.go;",
    "go.call(Tool as any);",
  ],
];

const OTHER_MEMBER = [
  [
    "class Tool { static get count() { return 0; } } class Other { static count = 0; }",
    "Object.assign(Other, { count: 5 });",
    "Tool.count + step",
  ],
  [
    "class Tool { static get count() { return 0; } } class Other { static count = 0; constructor() { Other.count++; } }",
    "void new Other();",
    "Tool.count + step",
  ],
  [
    "class Tool { static get count() { return 0; } } class Other { static count = 0; }",
    "Other.count += 1;",
    "Tool.count + step",
  ],
  [
    "class Tool { static get count() { return 0; } } class Base { static count = 0; } class Other extends Base { } const one = Other;",
    "Other.count = 5;",
    "Tool.count + step",
  ],
  [
    "class Tool { static get count() { return 0; } } class Other { static count = 0; static up() { return this.count; } }",
    "Other.count = 5; Other.up();",
    "Tool.count + step",
  ],
  [
    "class Box { count() { return 0; } } class Other { static count = 0; }",
    "Object.assign(Other, { count: 5 });",
    "new Box().count() + step",
  ],
  [
    "class Box { count() { return 0; } } class Other { static count = 0; constructor() { Other.count++; } }",
    "void new Other();",
    "new Box().count() + step",
  ],
  [
    "class Box { count() { return 0; } } class Other { static count = 0; }",
    "Other.count += 1;",
    "new Box().count() + step",
  ],
  [
    "class Box { count() { return 0; } } class Base { static count = 0; } class Other extends Base { } const one = Other;",
    "Other.count = 5;",
    "new Box().count() + step",
  ],
  [
    "class Box { count() { return 0; } } class Other { static count = 0; static up() { return this.count; } }",
    "Other.count = 5; Other.up();",
    "new Box().count() + step",
  ],
  [
    "class Tool { static count() { return 0; } } class Other { static count = 0; }",
    "Object.assign(Other, { count: 5 });",
    "Tool.count() + step",
  ],
  [
    "class Tool { static count() { return 0; } } class Other { static count = 0; constructor() { Other.count++; } }",
    "void new Other();",
    "Tool.count() + step",
  ],
  [
    "class Tool { static count() { return 0; } } class Other { static count = 0; }",
    "Other.count += 1;",
    "Tool.count() + step",
  ],
  [
    "class Tool { static count() { return 0; } } class Base { static count = 0; } class Other extends Base { } const one = Other;",
    "Other.count = 5;",
    "Tool.count() + step",
  ],
  [
    "class Tool { static count() { return 0; } } class Other { static count = 0; static up() { return this.count; } }",
    "Other.count = 5; Other.up();",
    "Tool.count() + step",
  ],
  [
    'class Tool { static "count" = 0; } class Other { static count = 0; }',
    "Object.assign(Other, { count: 5 });",
    'Tool["count"] + step',
  ],
  [
    'class Tool { static "count" = 0; } class Other { static count = 0; constructor() { Other.count++; } }',
    "void new Other();",
    'Tool["count"] + step',
  ],
  [
    'class Tool { static "count" = 0; } class Other { static count = 0; }',
    "Other.count += 1;",
    'Tool["count"] + step',
  ],
  [
    'class Tool { static "count" = 0; } class Base { static count = 0; } class Other extends Base { } const one = Other;',
    "Other.count = 5;",
    'Tool["count"] + step',
  ],
  [
    'class Tool { static "count" = 0; } class Other { static count = 0; static up() { return this.count; } }',
    "Other.count = 5; Other.up();",
    'Tool["count"] + step',
  ],
];

const OWN_FIELD = [
  [
    "class Other { static at: any = 0; } const keep = Object;",
    "Other.at = 5; keep.keys({});",
    "([0].at(0) ?? 0) + step",
  ],
  [
    "class One { has: any = 0; up() { this.has = 5; } } const one = new One();",
    "one.up();",
    "(new Set([1]).has(2) ? 1 : 0) + step",
  ],
  [
    "const box: any = { map: 0 }; const keep = Object;",
    "box.map = 5; keep.keys({});",
    "[0].map((one) => one)[0] + step",
  ],
  ["const box: any = { max: 0 };", "box.max = 5;", "Math.max(0, 0) + step"],
  ["class Other { static max: any = 0; }", "Other.max = 5;", "Math.max(0, 0) + step"],
  ["class Other { static max: any = 0; }", "Other.max = Other.max + 1;", "Math.max(0, 0) + step"],
  ["const other: any = () => 1;", "other.max = 5;", "Math.max(0, 0) + step"],
  [
    "class Other { static max: any = 0; } const keep = Object;",
    "Other.max = 5; keep.keys({});",
    "Math.max(0, 0) + step",
  ],
  [
    "const box: any = { max: 0 }; const keep = Object;",
    "box.max = 5; keep.keys({});",
    "Math.max(0, 0) + step",
  ],
  [
    "class One { max: any = 0; up() { this.max = 5; } } const one = new One();",
    "one.up();",
    "Math.max(0, 0) + step",
  ],
  [
    "class Other { static max: any = 0; }",
    "Other.max = 5; Object.getPrototypeOf({});",
    "Math.max(0, 0) + step",
  ],
  [
    "const box: any = { max: 0 };",
    "box.max = 5; Object.getPrototypeOf({});",
    "Math.max(0, 0) + step",
  ],
  [
    "class One { max: any = 0; up() { this.max = 5; } } const one = new One();",
    "one.up(); Object.getPrototypeOf(one);",
    "Math.max(0, 0) + step",
  ],
  [
    "class Other { static max: any = 0; static up() { this.max = 5; } }",
    "Other.up();",
    "Math.max(0, 0) + step",
  ],
  ["const box: any = { name: 0 };", "box.name = 5;", "(Object.name.length - 6) + step"],
  ["class Other { static name: any = 0; }", "Other.name = 5;", "(Object.name.length - 6) + step"],
  [
    "class Other { static name: any = 0; }",
    "Other.name = Other.name + 1;",
    "(Object.name.length - 6) + step",
  ],
  ["const other: any = () => 1;", "other.name = 5;", "(Object.name.length - 6) + step"],
  [
    "class Other { static name: any = 0; } const keep = Object;",
    "Other.name = 5; keep.keys({});",
    "(Object.name.length - 6) + step",
  ],
  [
    "const box: any = { name: 0 }; const keep = Object;",
    "box.name = 5; keep.keys({});",
    "(Object.name.length - 6) + step",
  ],
  [
    "class One { name: any = 0; up() { this.name = 5; } } const one = new One();",
    "one.up();",
    "(Object.name.length - 6) + step",
  ],
  [
    "class Other { static name: any = 0; }",
    "Other.name = 5; Object.getPrototypeOf({});",
    "(Object.name.length - 6) + step",
  ],
  [
    "const box: any = { name: 0 };",
    "box.name = 5; Object.getPrototypeOf({});",
    "(Object.name.length - 6) + step",
  ],
  [
    "class One { name: any = 0; up() { this.name = 5; } } const one = new One();",
    "one.up(); Object.getPrototypeOf(one);",
    "(Object.name.length - 6) + step",
  ],
  [
    "class Other { static name: any = 0; static up() { this.name = 5; } }",
    "Other.up();",
    "(Object.name.length - 6) + step",
  ],
  [
    "class Other { static size: any = 0; }",
    "Other.size = 5; Object.getPrototypeOf({});",
    "new Map().size + step",
  ],
];

const BUILTIN_FIELD = [
  ["const keep = Object;", "keep.assign(Math, { max: () => 9 });", "Math.max(0, step)"],
  [
    "const keep = Object;",
    "keep.keys({}); const two = keep; two.assign(Math, { max: () => 9 });",
    "Math.max(0, step)",
  ],
  [
    "const keep = Object; const two = keep;",
    "keep.keys({}); two.assign(Math, { max: () => 9 });",
    "Math.max(0, step)",
  ],
  [
    "const keep = Object;",
    'keep.defineProperty(Math, "max", { value: () => 9 });',
    "Math.max(0, step)",
  ],
  ["const keep = Object;", 'keep["assign"](Math, { max: () => 9 });', "Math.max(0, step)"],
  [
    "let keep: any = Object;",
    "keep.keys({}); keep.assign(Math, { max: () => 9 });",
    "Math.max(0, step)",
  ],
  [
    "const keep = Object; const all: any = { keep };",
    "keep.keys({}); all.keep.assign(Math, { max: () => 9 });",
    "Math.max(0, step)",
  ],
  [
    "const keep = Object; const all: any = { keep };",
    'keep.keys({}); all["keep"].assign(Math, { max: () => 9 });',
    "Math.max(0, step)",
  ],
  [
    "const keep = Object;",
    "const top: any = keep.getPrototypeOf(function () {}); top.call = () => 9; (Math as any).max = () => 9;",
    "Math.max(0, step)",
  ],
  [
    "const keep = Object;",
    "keep.keys({}); const { assign } = keep; assign(Math, { max: () => 9 });",
    "Math.max(0, step)",
  ],
  ["const box: any = Object.assign(Math, {});", "box.max = () => 9;", "Math.max(0, step)"],
  ["const one: any = Math; const box = one;", "box.max = () => 9;", "Math.max(0, step)"],
  ["const box: any = { at: Math };", "box.at.max = () => 9;", "Math.max(0, step)"],
  [
    "class Box { at: any = Math; } const box = new Box();",
    "box.at.max = () => 9;",
    "Math.max(0, step)",
  ],
  ["const box: any = Math;", "box.max = () => 9;", "Math.max(0, step)"],
  ["class Box { static at: any = Math; }", "Box.at.max = () => 9;", "Math.max(0, step)"],
  [
    "class Box { static max: any; } (Box as any) = Math;",
    "Box.max = () => 9;",
    "Math.max(0, step)",
  ],
  ["const box: any = Math;", "delete box.max;", "Math.max(0, step)"],
  [
    "function Base(this: any) { return Math; } class Box extends (Base as any) { max: any; }",
    "(new (Box as any)()).max = () => 9;",
    "Math.max(0, step)",
  ],
  [
    "function Base(this: any) { return Math; } class Box extends (Base as any) { constructor() { super(); (this as any).max = () => 9; } }",
    "new (Box as any)();",
    "Math.max(0, step)",
  ],
  [
    "function Base(this: any) { return Math; } class Box extends (Base as any) { max = () => 9; }",
    "new (Box as any)();",
    "Math.max(0, step)",
  ],
  [
    "function Box(this: any) { return Math; }",
    "(new (Box as any)()).max = () => 9;",
    "Math.max(0, step)",
  ],
  [
    "class Box { max: any; constructor() { return Math as any; } } const box = new Box();",
    "box.max = () => 9;",
    "Math.max(0, step)",
  ],
  [
    "class Box { max: any; constructor() { return Math as any; } }",
    "new Box().max = () => 9;",
    "Math.max(0, step)",
  ],
  [
    "class Box { max: any; } (Box as any) = function () { return Math; };",
    "new Box().max = () => 9;",
    "Math.max(0, step)",
  ],
  [
    "let Box: any = class { }; Box = function () { return Math; };",
    "(new Box()).max = () => 9;",
    "Math.max(0, step)",
  ],
  [
    "const box: any = {};",
    "Object.getPrototypeOf(box).max = 1; (Math as any).max = () => 9;",
    "Math.max(0, step)",
  ],
  ["const poke = (held: any = Math) => { held.max = () => 9; };", "poke();", "Math.max(0, step)"],
  ["const poke = (held: any) => { held.max = () => 9; };", "poke(Math);", "Math.max(0, step)"],
  [
    "const keep = Object;",
    "(keep as any).prototype.at = () => 9; delete (Array.prototype as any).at;",
    "([0].at(0) ?? 0) + step",
  ],
  [
    "class Box extends Array { }",
    "(Object.getPrototypeOf(Box.prototype) as any).at = () => 9;",
    "([0].at(0) ?? 0) + step",
  ],
  ["const list: any = [];", "list.constructor.prototype.at = () => 9;", "([0].at(0) ?? 0) + step"],
  ["const list: any = [];", "Object.getPrototypeOf(list).at = () => 9;", "([0].at(0) ?? 0) + step"],
  ["const list: any = [];", "list.__proto__.at = () => 9;", "([0].at(0) ?? 0) + step"],
  [
    "class Box extends Array { static up() { (super.prototype as any).at = () => 9; } }",
    "Box.up();",
    "([0].at(0) ?? 0) + step",
  ],
  [
    "class Box { max: any; set1 = function (this: any) { this.max = () => 9; }; }",
    "Object.assign(Math, new Box()); (Math as any).set1();",
    "Math.max(0, step)",
  ],
  [
    "class Box { max: any; set1() { this.max = () => 9; } }",
    "const run = new Box().set1.bind(Math as any); run();",
    "Math.max(0, step)",
  ],
  [
    "class Box { max: any; set1() { this.max = () => 9; } }",
    "new Box().set1.call(Math as any);",
    "Math.max(0, step)",
  ],
  [
    "class Box { max: any; set1() { this.max = () => 9; } }",
    "Object.setPrototypeOf(Math, Box.prototype); (Math as any).set1();",
    "Math.max(0, step)",
  ],
  [
    "class Box { max: any; set1() { this.max = () => 9; } }",
    "(Math as any).__proto__ = Box.prototype; (Math as any).set1();",
    "Math.max(0, step)",
  ],
  [
    "const box = { max: 0 as any, set1() { this.max = () => 9; } };",
    "Object.assign(Math, box); (Math as any).set1();",
    "Math.max(0, step)",
  ],
  [
    "const box = { max: 0 as any, set1() { this.max = () => 9; } };",
    "box.set1.call(Math as any);",
    "Math.max(0, step)",
  ],
  [
    "class Box { max: any; set1() { this.max = () => 9; } }",
    "(Math as any).set1 = Box.prototype.set1; (Math as any).set1();",
    "Math.max(0, step)",
  ],
  [
    "class Box { max: any; set1() { this.max = () => 9; } }",
    "Reflect.apply(Box.prototype.set1, Math, []);",
    "Math.max(0, step)",
  ],
  [
    "class Box { set up(value: any) { (this as any).max = value; } }",
    'Reflect.set(Box.prototype, "up", () => 9, Math);',
    "Math.max(0, step)",
  ],
  [
    "class Box { static max: any; static set1() { this.max = () => 9; } }",
    "Box.set1.call(Math as any);",
    "Math.max(0, step)",
  ],
];

describe("laws beside an export that writes a member of a class", () => {
  it.each(OTHER_CLASS)("proves a claim on another class: %s %s", (setup, body) => {
    expect(isProved(createLaw(`${TOOL}\n${setup}`, body, COUNT))).toBe(true);
  });

  it.each(SAME_CLASS)("doesn't prove a claim that the write may break: %s %s", (setup, body) => {
    expect(isProved(createLaw(`${TOOL}\n${setup}`, body, COUNT))).toBe(false);
  });

  it.each(OTHER_MEMBER)(
    "proves a claim on a member of the same name: %s %s",
    (setup, body, read) => {
      expect(isProved(createLaw(setup, body, read))).toBe(true);
    },
  );
});

describe("laws beside an export that writes a field with the name of a built-in member", () => {
  it.each(OWN_FIELD)("proves a claim on the built-in member: %s %s", (setup, body, read) => {
    expect(isProved(createLaw(setup, body, read))).toBe(true);
  });

  it.each(BUILTIN_FIELD)(
    "doesn't prove a claim when the write reaches the built-in: %s %s",
    (setup, body, read) => {
      expect(isProved(createLaw(setup, body, read))).toBe(false);
    },
  );
});

const createContract = (body: string, claim: string) => `
export const put = (size: number): number => { ${body} return 1; };
TLA.contract(put, ({ exit }) => ${claim});
`;

const LONG = `let top: any = {};
  for (let index = 0; index < 9000; index++) top = Object.create(top);
  const own: any = {};
  Object.setPrototypeOf(own, top);
  own.extra = 1;`;

const CIRCLE = `const target: any = {};
  Object.setPrototypeOf(target, new Proxy(target, {}));
  target.extra = 1;`;

describe("contracts on a write through a long chain of prototypes", () => {
  it.each([
    [LONG, "exit.ok"],
    [CIRCLE, "!exit.ok"],
  ])("proves what JavaScript does: %s", (body, claim) => {
    expect(isProved(createContract(body, claim))).toBe(true);
  });

  it.each([
    [LONG, "!exit.ok"],
    [CIRCLE, "exit.ok"],
  ])("doesn't prove the opposite: %s", (body, claim) => {
    expect(isProved(createContract(body, claim))).toBe(false);
  });
});
