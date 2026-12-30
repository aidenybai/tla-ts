import { request } from "tla-ts:io";

let balance = 2;

export const readBalance = () => request("read", () => balance);

export const writeBalance = (value: number) =>
  request("write", () => {
    balance = value;
  });

export const getBalance = () => balance;
