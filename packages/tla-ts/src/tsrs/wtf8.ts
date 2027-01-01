import { TlaTypeScriptError } from "../errors";

// HACK: the decoder in the tsrs package drops a leading byte order mark, which can start a string literal.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

const SURROGATE_LEAD = 0xed;

const getSurrogatePosition = (bytes: Uint8Array, start: number) => {
  for (
    let position = bytes.indexOf(SURROGATE_LEAD, start);
    position !== -1;
    position = bytes.indexOf(SURROGATE_LEAD, position + 1)
  ) {
    if (bytes[position + 1] >= 0xa0) return position;
  }
  return -1;
};

export const decodeText = (bytes: Uint8Array): string => {
  let text = "";
  let start = 0;
  for (
    let position = getSurrogatePosition(bytes, 0);
    position !== -1;
    position = getSurrogatePosition(bytes, start)
  ) {
    text += decoder.decode(bytes.subarray(start, position));
    text += String.fromCharCode(
      0xd000 | ((bytes[position + 1] & 0x3f) << 6) | (bytes[position + 2] & 0x3f),
    );
    start = position + 3;
  }
  return text + decoder.decode(start === 0 ? bytes : bytes.subarray(start));
};

const SURROGATE_START = 0xd800;
const STAND_IN_START = 0xe000;
const LONE_SURROGATE = /\p{Surrogate}/gu;
const STAND_IN = /[\ue000-\ue7ff]/g;
const WRITTEN_STAND_IN = /[\ue000-\ue7ff]|\\u\{?0*e[0-7]|&#/i;

const shiftCharacter = (character: string, distance: number) =>
  String.fromCharCode(character.charCodeAt(0) + distance);

// HACK: tsrs refuses a request that has half of a surrogate pair, so a private-use character stands for it.
export const hideSurrogates = (text: string) => {
  if (text.isWellFormed()) return text;
  if (WRITTEN_STAND_IN.test(text)) {
    throw new TlaTypeScriptError(
      "tla-ts can't read code that has both half of a surrogate pair and a character from U+E000 to U+E7FF",
    );
  }
  return text.replace(LONE_SURROGATE, (character) =>
    shiftCharacter(character, STAND_IN_START - SURROGATE_START),
  );
};

export const restoreSurrogates = (text: string) =>
  text.replace(STAND_IN, (character) =>
    shiftCharacter(character, SURROGATE_START - STAND_IN_START),
  );
