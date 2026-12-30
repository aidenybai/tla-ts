import { request } from "tla-ts:io";

let saved: string | null = JSON.stringify({ state: { theme: "dark" }, version: 0 });

export const disk = {
  getItem: async (_name: string) => {
    const value = await request("read", () => saved);
    await request("respond", () => undefined);
    return value;
  },
  setItem: (_name: string, value: string) => {
    saved = value;
  },
  removeItem: (_name: string) => {
    saved = null;
  },
};
