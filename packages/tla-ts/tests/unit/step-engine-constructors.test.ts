import { beforeAll, describe, expect, it } from "vite-plus/test";
import { countStatesInNode } from "./node-paths";
import { createStepEngineHarness, getCounts } from "./step-engine-harness";

const harness = createStepEngineHarness();
const checkModel = harness.checkModel;

beforeAll(async () => {
  await Promise.all([
    checkModel("export const run = () => {};", "differential"),
    checkModel("export const run = () => {};", "off"),
  ]);
});

const FIELDS = "  input: number;\n  value: number;\n";
const PLAIN = `class Plain {
  input: number;
  target: unknown;
  constructor(input: number) {
    this.input = touch(input);
    this.target = new.target;
  }
}
`;

const CASES = [
  [
    "a field initialiser throws",
    `class Base {
  input: number;
  constructor(input: number) {
    this.input = input;
  }
}
export class Case extends Base {
  value: number = failAtOne(this.input);
  constructor(input: 0 | 1 | 2) {
    super(input);
  }
}
`,
  ],
  [
    "a base constructor throws",
    `class Base {
  input: number;
  constructor(input: number) {
    this.input = failAtOne(input);
  }
}
export class Case extends Base {
  value: number;
  constructor(input: 0 | 1 | 2) {
    super(input);
    this.value = input;
  }
}
`,
  ],
  [
    "it throws before super()",
    `${PLAIN}export class Case extends Plain {
  value: number;
  constructor(input: 0 | 1 | 2) {
    failAtOne(input);
    super(input);
    this.value = this.input;
  }
}
`,
  ],
  [
    "it throws after super()",
    `${PLAIN}export class Case extends Plain {
  value: number;
  constructor(input: 0 | 1 | 2) {
    super(input);
    failAtOne(input);
    this.value = this.target === Case ? input : 9;
  }
}
`,
  ],
  [
    "it reads this before super()",
    `${PLAIN}export class Case extends Plain {
  value: number;
  constructor(input: 0 | 1 | 2) {
    if (input === 1) this.value = touch(input);
    super(input);
    this.value = input;
  }
}
`,
  ],
  [
    "it returns without super()",
    `${PLAIN}export class Case extends Plain {
  value: number;
  constructor(input: 0 | 1 | 2) {
    if (touch(input) !== 1) {
      super(input);
      this.value = input;
    }
  }
}
`,
  ],
  [
    "it calls super() twice",
    `${PLAIN}export class Case extends Plain {
  value: number;
  constructor(input: 0 | 1 | 2) {
    super(input);
    if (input === 1) super(input);
    this.value = input;
  }
}
`,
  ],
  [
    "a parameter default throws",
    `class Base {
  input: number;
  constructor(input: number, half = failAtOne(input) / 2) {
    this.input = half * 2;
  }
}
export class Case extends Base {
  value: number;
  constructor(input: 0 | 1 | 2) {
    super(input);
    this.value = this.input;
  }
}
`,
  ],
  [
    "a getter of new.target.prototype throws",
    `${PLAIN}export class Case {
${FIELDS}  constructor(input: 0 | 1 | 2) {
    const target = Object.defineProperty(function () {}.bind(null), "prototype", {
      get: () => (failAtOne(input) === 0 ? Array.prototype : Case.prototype),
    });
    const made: Plain = Reflect.construct(Plain, [input], target);
    this.input = made.input;
    this.value = made instanceof Array ? 3 : made instanceof Case ? input : 9;
  }
}
`,
  ],
  [
    "Reflect.construct gives it another new.target",
    `${PLAIN}class Other {}
export class Case {
${FIELDS}  constructor(input: 0 | 1 | 2) {
    const made: Plain = Reflect.construct(Plain, [input], input === 1 ? Other : Plain);
    this.input = made.input;
    this.value = made instanceof Other && made.target === Other ? 3 : made instanceof Plain ? input : 9;
  }
}
`,
  ],
  [
    "a derived class returns an object",
    `${PLAIN}export class Case extends Plain {
  value: number;
  constructor(input: 0 | 1 | 2) {
    super(input);
    this.value = input;
    if (input === 1) return { value: 3 } as Case;
  }
}
`,
  ],
  [
    "a derived class returns a primitive",
    `${PLAIN}export class Case extends Plain {
  value: number;
  constructor(input: 0 | 1 | 2) {
    super(input);
    this.value = input;
    if (input === 1) return 3 as any;
  }
}
`,
  ],
  [
    "a base class returns a primitive",
    `export class Case {
${FIELDS}  constructor(input: 0 | 1 | 2) {
    this.input = touch(input);
    this.value = input;
    if (input === 1) return 3 as any;
  }
}
`,
  ],
] as const;

const INPUTS = [0, 1, 2];

describe("constructs a class's instances natively as Node and JS.tla do", () => {
  const getSource = (declaration: string, most: number) => `let writes = 0;
let total = 0;
const touch = (input: number) => {
  writes = (writes + 1) % 3;
  return input;
};
const failAtOne = (input: number) => {
  if (touch(input) === 1) throw new RangeError("one");
  return input;
};
${declaration}export class Holder {
  value: number;
  constructor(input: 0 | 1 | 2) {
    try {
      this.value = getValue(new Case(input));
    } catch (error) {
      this.value = 4 + getValue(new Case(0)) + (error as Error).name.length;
    }
  }
}
const getValue = (made: Case) => made.value + (made instanceof Case ? 0 : 1);
export const add = (made: Case) => {
  total = (total + getValue(made)) % 5;
  if (total > ${most}) throw new Error("too far: " + total);
};
export const hold = (holder: Holder) => {
  total = (total + holder.value) % 5;
};
`;
  const getCalls = (source: string) => [
    ...INPUTS.map((input) => `add(new Case(${input}))`).filter((call) => {
      try {
        countStatesInNode(source, [call.slice(4, -1)], "0");
        return true;
      } catch {
        return false;
      }
    }),
    ...INPUTS.map((input) => `hold(new Holder(${input}))`),
  ];

  it.each(CASES)("where %s", async (_title, declaration) => {
    const source = getSource(declaration, 4);
    const native = await checkModel(source, "differential");
    expect(native.message).toBeUndefined();
    expect(native.entries.map((entry) => entry[0])).toContain("Construct");
    expect(native.fallbacks.filter((entry) => entry[0].startsWith("native: "))).toEqual([]);
    expect(native.distinct).toBe(countStatesInNode(source, getCalls(source), "[total, writes]"));
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });

  it.each(CASES)("stopping at a wrong total where %s", async (_title, declaration) => {
    const source = getSource(declaration, 3);
    const native = await checkModel(source, "differential");
    expect(native.message).toContain("too far: 4");
    expect(() => countStatesInNode(source, getCalls(source), "[total, writes]")).toThrow(
      "too far: 4",
    );
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});
