import { Document, isPair, isScalar, parseDocument, visit } from "yaml";

const doc = parseDocument("stock: 0 # left\nsold: 0\n");

const read = (key: string) => Number(doc.get(key));

export const buy = () => {
  if (read("stock") + read("sold") < 4) doc.set("stock", read("stock") + 1);
};

export const sell = () => {
  if (read("stock") === 0) return;
  doc.set("stock", read("stock") - 1);
  doc.set("sold", read("sold") + 1);
};

export const isStockKept = () => read("stock") >= 0 && read("sold") >= 0;

export const isReadBack = () => {
  const value = doc.toJS();
  return value.stock === read("stock") && value.sold === read("sold");
};

export const isCloneApart = () => {
  const copy = doc.clone();
  copy.set("stock", read("stock") + 1);
  copy.delete("sold");
  return (
    copy.get("stock") === read("stock") + 1 &&
    !copy.has("sold") &&
    doc.has("sold") &&
    doc.toJS().stock === read("stock")
  );
};

export const isPathKept = () => {
  const report = new Document({ log: [read("sold"), read("stock")] });
  report.setIn(["totals", "all"], read("stock") + read("sold"));
  report.deleteIn(["log", 0]);
  return (
    report.getIn(["log", 0]) === read("stock") &&
    report.toJS().totals.all === read("stock") + read("sold")
  );
};

export const isVisitComplete = () => {
  let sum = 0;
  visit(new Document({ sold: read("sold"), log: [read("stock"), read("stock")] }), {
    Pair: (_key, pair) => {
      if (isPair(pair) && isScalar(pair.value)) sum += Number(pair.value.value);
    },
    Seq: (_key, list) => {
      for (const item of list.items) if (isScalar(item)) sum += Number(item.value);
    },
  });
  return sum === read("sold") + 2 * read("stock");
};
