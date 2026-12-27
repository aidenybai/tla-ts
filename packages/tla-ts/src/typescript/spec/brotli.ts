import { BROTLI_COMMON, WORD_BITS, WORD_OFFSETS } from "./brotli-common";
import { BROTLI_DECODER } from "./brotli-decoder";
import { BROTLI_DICTIONARY } from "./brotli-dictionary";

export const getBrotliDecoderText = () => {
  const words = process
    .getBuiltinModule("node:zlib")
    .brotliDecompressSync(Buffer.from(BROTLI_DICTIONARY, "base64"))
    .toString("latin1");
  return `const WORDS = ${JSON.stringify(words)};
const WORD_BITS = ${JSON.stringify(WORD_BITS)};
const WORD_OFFSETS = ${JSON.stringify(WORD_OFFSETS)};
${BROTLI_COMMON}${BROTLI_DECODER}return BrotliDecoder;
`;
};
