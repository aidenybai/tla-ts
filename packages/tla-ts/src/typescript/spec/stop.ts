import { CLOCK_FORK_STOP, SCHEDULER_FORK_STOP } from "./clock";
import type { LearnedLibrary } from "../system";
import { getNodeProcess } from "./node-library";
import { isReferenceNode } from "./realm";
import { createRecord } from "../../values";

export const TLA_ESCAPES = new Map([
  ['"', '\\"'],
  ["\\", "\\\\"],
  ["\n", "\\n"],
  ["\t", "\\t"],
  ["\f", "\\f"],
  ["\r", "\\r"],
]);

const TLC_ESCAPES = new Map([...TLA_ESCAPES].map((entry) => [entry[1][1], entry[0]]));

export const getTlcText = (text: string) =>
  text.replace(/\\(.)/g, (_value, character: string) => TLC_ESCAPES.get(character) ?? character);

export const getAssertText = (message: string) => {
  const quoted = message
    .split('The first argument of Assert evaluated to FALSE; the second argument was:\n"')
    .at(1);
  return quoted === undefined ? undefined : getTlcText(quoted.slice(0, -1));
};

export const UNNAMED_STOP = "tla-ts can't call a function that its script names nowhere else";

export const isUnnamedStop = (message: string) => getAssertText(message) === UNNAMED_STOP;

interface LibraryStop {
  library: LearnedLibrary;
  firstMinor: number;
  pattern: RegExp;
}

const LIBRARY_STOPS: readonly LibraryStop[] = [
  {
    library: "util",
    firstMinor: 0,
    pattern:
      /^tla-ts can't run (?:the host's util, which JS\.tla leaves out|Node's util\.\w+, which it doesn't model yet)$/,
  },
  {
    library: "stream",
    firstMinor: 0,
    pattern:
      /^tla-ts can't run Node's stream(?:\/promises)?(?:\.\w+)?, which it doesn't model yet$/,
  },
  {
    library: "crypto",
    firstMinor: 11,
    pattern:
      /^tla-ts can't run Node's crypto(?:\.(?:createHash|createHmac|createPrivateKey|createPublicKey|createSecretKey|getHashes|hash|timingSafeEqual|constants|Hash|Hmac|KeyObject))?, which it doesn't model yet$/,
  },
];

export const getStoppedLibrary = (message: string) => {
  const text = isReferenceNode() ? getAssertText(message) : undefined;
  if (text === undefined) return undefined;
  const minor = Number(getNodeProcess().versions.node?.split(".")[1]);
  return LIBRARY_STOPS.find((stop) => minor >= stop.firstMinor && stop.pattern.test(text))?.library;
};

export const getLibraryKey = async (library: LearnedLibrary) =>
  createRecord([
    ["goal", library],
    ["text", library === "crypto" ? (await import("./crypto")).getCryptoText() : ""],
  ]);

export const isLoweredStop = (message: string) => {
  const text = getAssertText(message);
  return (
    text === CLOCK_FORK_STOP ||
    text === SCHEDULER_FORK_STOP ||
    (text !== undefined &&
      text.startsWith("tla-ts can't keep ") &&
      text.endsWith(" in a model's lowered state yet"))
  );
};
