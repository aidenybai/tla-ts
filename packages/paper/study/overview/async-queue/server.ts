import { request } from "tla-ts:io";

let saved = 0;

export const put = (value: number) =>
  request("put", () => {
    saved = value;
  });

export const getSaved = () => saved;
