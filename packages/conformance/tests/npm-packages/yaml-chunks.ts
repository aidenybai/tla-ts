import { Composer, Parser } from "yaml";

const SOURCE = "a:\n  - b\n  - c\n";

let list = '{"a":["b","c"]}';

export const read = (size: 3 | 4 | 5) => {
  const parser = new Parser();
  const tokens = [
    ...parser.parse(SOURCE.slice(0, size), true),
    ...parser.parse(SOURCE.slice(size)),
  ];
  list = [...new Composer().compose(tokens)].map((doc) => JSON.stringify(doc.toJS())).join();
};

export const isListKept = () => list === '{"a":["b","c"]}';
