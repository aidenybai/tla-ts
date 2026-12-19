import { type EssayBlock, ESSAY, getSpokenWord } from "./cyber-essay";
import narration from "./cyber-narration.json";

const END_SECONDS = 4.5;

export const NARRATION_SECONDS = narration.duration;
export const DURATION = narration.duration + END_SECONDS;

const getStarts = (block: EssayBlock, index: number) => {
  const characters = narration.lines[index].characters;
  let offset = 0;
  return block.text.split(" ").map((text) => {
    const start = characters[offset];
    offset += getSpokenWord(text).length + 1;
    return { text, start };
  });
};

const STARTS = ESSAY.flatMap((block, blockIndex) =>
  getStarts(block, blockIndex).map((word) => ({ ...word, blockIndex })),
);

export const WORDS = STARTS.map((word, index) => ({
  ...word,
  end: Math.min(word.start + 0.9, STARTS[index + 1]?.start ?? narration.duration),
}));
export const BLOCK_WORDS = ESSAY.map((_block, blockIndex) =>
  WORDS.filter((word) => word.blockIndex === blockIndex),
);
const WORD_STARTS = WORDS.map((word) => word.start);

export const getWordAt = (time: number) => {
  let low = 0;
  let high = WORD_STARTS.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (WORD_STARTS[middle] <= time) low = middle;
    else high = middle - 1;
  }
  return low;
};

export const getProgress = (time: number, start: number, duration: number) => {
  const part = Math.min(1, Math.max(0, (time - start) / duration));
  return part * part * part * (part * (part * 6 - 15) + 10);
};
