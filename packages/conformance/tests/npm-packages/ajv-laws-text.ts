import { Ajv } from "ajv/dist/jtd.js";
import { TLA } from "tla";

interface Parcel {
  count: number;
  weight: number;
}

const typed = new Ajv({ allErrors: true, meta: false, validateSchema: false });
const writeParcel = typed.compileSerializer<Parcel>({
  properties: { count: { type: "int32" }, weight: { type: "int32" } },
});
const readParcel = typed.compileParser<Parcel>({
  properties: { count: { type: "int32" }, weight: { type: "int32" } },
});

const isInt32 = (value: number) => value >= -2_147_483_648 && value < 2_147_483_648;

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) =>
    !(count >= 0 && isInt32(count)) || readParcel(`{"count":${count},"weight":7}`)?.count === count,
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) =>
    !(count < 0 && isInt32(count)) || readParcel(`{"count":${count},"weight":7}`)?.count === count,
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) =>
    !(count >= 0 && isInt32(count)) ||
    readParcel(` {"count": 12, "weight": ${count}} `)?.weight === count,
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) =>
    !(count >= 0 && isInt32(count)) || readParcel(`{"count":${count}}`) === undefined,
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) =>
    !(count >= 2_147_483_648 && count < 10_000_000_000) ||
    readParcel(`{"count":${count},"weight":7}`) === undefined,
);

TLA.forall(
  TLA.values(-5, 0, 7),
  TLA.values(-5, 0, 7),
  (count: number, weight: number) =>
    writeParcel({ count, weight }) === `{"count":${count},"weight":${weight}}`,
);
