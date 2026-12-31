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
