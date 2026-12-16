import { request } from "tla-ts:io";

const rows = new Map<string, string>([["a", "running"]]);
let isCompleted = false;

const write = (id: string, status: string) => {
  rows.set(id, status);
  if (status === "completed") isCompleted = true;
};

export const select = (id: string) => request(`select ${id}`, () => rows.get(id));

export const update = (id: string, status: string) =>
  request(`update ${id} ${status}`, () => write(id, status));

export const updateUnless = (id: string, status: string, unless: string) =>
  request(`update ${id} ${status} unless ${unless}`, () => {
    if (rows.get(id) === unless) throw new Error(`The run is already ${unless}`);
    write(id, status);
  });

export const isCompletedKept = () => !isCompleted || rows.get("a") === "completed";
