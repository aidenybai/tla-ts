import superjson, {
  allowErrorProps,
  deserialize,
  parse,
  registerClass,
  registerCustom,
  registerSymbol,
  serialize,
  stringify,
  SuperJSON,
} from "superjson";

class Point {
  left = 0;
}

class Celsius {
  degrees: number;
  constructor(degrees: number) {
    this.degrees = degrees;
  }
}

const tag = Symbol("tag");
registerClass(Point);
registerSymbol(tag, "tag");
registerCustom<Celsius, number>(
  {
    isApplicable: (value): value is Celsius => value instanceof Celsius,
    serialize: (value) => value.degrees,
    deserialize: (degrees) => new Celsius(degrees),
  },
  "celsius",
);
allowErrorProps("code");

const separate = new SuperJSON({ dedupe: true });

type Kind =
  | "map"
  | "set"
  | "date"
  | "bigint"
  | "undefined"
  | "regexp"
  | "nan"
  | "infinity"
  | "negative zero"
  | "bytes"
  | "point"
  | "symbol"
  | "celsius"
  | "error";

let kind: Kind = "map";

const create = (which: Kind): unknown => {
  switch (which) {
    case "map":
      return new Map([["apple", 1]]);
    case "set":
      return new Set([1, 2]);
    case "date":
      return new Date(5);
    case "bigint":
      return 12n;
    case "undefined":
      return undefined;
    case "regexp":
      return /a+/gi;
    case "nan":
      return Number.NaN;
    case "infinity":
      return Number.NEGATIVE_INFINITY;
    case "negative zero":
      return -0;
    case "bytes":
      return Uint8Array.of(1, 2);
    case "point":
      return Object.assign(new Point(), { left: 3 });
    case "symbol":
      return tag;
    case "celsius":
      return new Celsius(4);
    case "error":
      return Object.assign(new Error("failed"), { code: 7 });
  }
};

const isKept = (which: Kind, value: unknown) => {
  switch (which) {
    case "map":
      return value instanceof Map && value.size === 1 && value.get("apple") === 1;
    case "set":
      return value instanceof Set && [...value].join() === "1,2";
    case "date":
      return value instanceof Date && value.getTime() === 5;
    case "bigint":
      return value === 12n;
    case "undefined":
      return value === undefined;
    case "regexp":
      return value instanceof RegExp && String(value) === "/a+/gi";
    case "nan":
      return Number.isNaN(value);
    case "infinity":
      return value === Number.NEGATIVE_INFINITY;
    case "negative zero":
      return Object.is(value, -0);
    case "bytes":
      return value instanceof Uint8Array && value.join() === "1,2";
    case "point":
      return value instanceof Point && value.left === 3;
    case "symbol":
      return value === tag;
    case "celsius":
      return value instanceof Celsius && value.degrees === 4;
    case "error":
      return (
        value instanceof Error && value.message === "failed" && "code" in value && value.code === 7
      );
  }
};

export const choose = (next: Kind) => {
  kind = next;
};

export const isTextRoundTripKept = () =>
  isKept(kind, parse(stringify(create(kind)))) &&
  isKept(kind, superjson.parse(superjson.stringify(create(kind))));

export const isValueRoundTripKept = () => {
  const nested = deserialize<{ list: unknown[] }>(serialize({ list: [create(kind), 1] }), {
    inPlace: true,
  });
  return isKept(kind, nested.list[0]) && nested.list[1] === 1;
};

export const isSharingKept = () => {
  const shared = { count: 1 };
  const read = separate.deserialize<{ left: object; right: object }>(
    separate.serialize({ left: shared, right: shared }),
  );
  return read.left === read.right;
};
