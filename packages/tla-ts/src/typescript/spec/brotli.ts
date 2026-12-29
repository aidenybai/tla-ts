import { BROTLI_COMMON, WORD_BITS, WORD_OFFSETS } from "./brotli-common";
import { BROTLI_DECODER } from "./brotli-decoder";
import { BROTLI_DICTIONARY, FROZEN_WORDS } from "./brotli-dictionary";
import { BROTLI_ENCODER } from "./brotli-encoder";
import { getStaticTables } from "./brotli-tables";

const decompress = (text: string) =>
  process.getBuiltinModule("node:zlib").brotliDecompressSync(Buffer.from(text, "base64"));

const getBrotliText = (constants: Record<string, unknown>, code: string) =>
  `${Object.entries({ WORD_BITS, WORD_OFFSETS, ...constants })
    .map((entry) => `const ${entry[0]} = ${JSON.stringify(entry[1])};\n`)
    .join("")}${BROTLI_COMMON}${code}`;

export const getBrotliDecoderText = () =>
  getBrotliText(
    { WORDS: decompress(BROTLI_DICTIONARY).toString("latin1") },
    `${BROTLI_DECODER}return BrotliDecoder;\n`,
  );

export const getBrotliEncoderText = () => {
  const words = decompress(BROTLI_DICTIONARY);
  return getBrotliText(
    { WORDS: words.toString("latin1"), ...getStaticTables(words, decompress(FROZEN_WORDS)) },
    `${BROTLI_ENCODER}return BrotliEncoder;\n`,
  );
};
