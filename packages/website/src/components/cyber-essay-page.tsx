import { cn } from "cn";
import { Fragment, memo, type RefObject } from "react";
import { ESSAY } from "./cyber-essay";
import { BLOCK_WORDS, getProgress, getWordAt, NARRATION_SECONDS } from "./cyber-timeline";

const UNSPOKEN = [204, 204, 204];
const MIXED = [232, 119, 75];
const ORANGE = [234, 88, 12];
const INK = [21, 21, 21];
const CHARACTER_STAGGER = 0.03;
const REVEAL_SECONDS = 0.7;
const SETTLE_SECONDS = 0.35;
const ANCHOR_Y = 470;
const CAMERA_SAMPLES = 49;
const CAMERA_SPREAD_SECONDS = 0.55;

interface Word {
  text: string;
  start: number;
  end: number;
}

const getMixed = (target: number[], source: number[], progress: number) =>
  `rgb(${source.map((part, index) => Math.round(part + (target[index] - part) * progress)).join(" ")})`;

const getSettleAt = (word: Word) =>
  Math.max(word.end, word.start + REVEAL_SECONDS + word.text.length * CHARACTER_STAGGER);

const getCharacterColor = (time: number, start: number, settleAt: number) => {
  const since = time - start;
  if (since < 0) return `rgb(${UNSPOKEN.join(" ")})`;
  if (since < REVEAL_SECONDS * 0.3)
    return getMixed(MIXED, UNSPOKEN, since / (REVEAL_SECONDS * 0.3));
  if (since < REVEAL_SECONDS)
    return getMixed(ORANGE, MIXED, (since - REVEAL_SECONDS * 0.3) / (REVEAL_SECONDS * 0.7));
  return getMixed(INK, ORANGE, Math.min(1, Math.max(0, (time - settleAt) / SETTLE_SECONDS)));
};

const getBlockTime = (time: number, blockIndex: number) => {
  const words = BLOCK_WORDS[blockIndex];
  if (time < words[0].start) return -1;
  if (time > getSettleAt(words[words.length - 1]) + SETTLE_SECONDS) return Number.POSITIVE_INFINITY;
  return time;
};

interface WordProps {
  word: Word;
  time: number;
}

const getWordTime = (time: number, word: Word) => {
  if (time < word.start) return -1;
  if (time > getSettleAt(word) + SETTLE_SECONDS) return Number.POSITIVE_INFINITY;
  return time;
};

const SpokenWord = memo((props: WordProps) => {
  const settleAt = getSettleAt(props.word);
  const colors = [...props.word.text].map((_character, index) =>
    getCharacterColor(props.time, props.word.start + index * CHARACTER_STAGGER, settleAt),
  );
  if (colors.every((color) => color === colors[0]))
    return (
      <span data-word style={{ color: colors[0] }}>
        {props.word.text}
      </span>
    );
  const stops = colors.map(
    (color, index) => `${color} ${(((index + 0.5) / colors.length) * 100).toFixed(1)}%`,
  );
  return (
    <span
      data-word
      style={{
        color: "transparent",
        backgroundImage: `linear-gradient(to right, ${stops.join(", ")})`,
        WebkitBackgroundClip: "text",
        backgroundClip: "text",
      }}
    >
      {props.word.text}
    </span>
  );
});

interface BlockProps {
  blockIndex: number;
  time: number;
}

const Words = (props: BlockProps) =>
  BLOCK_WORDS[props.blockIndex].map((word, index) => (
    <Fragment key={index}>
      {index === 0 ? null : " "}
      <SpokenWord word={word} time={getWordTime(props.time, word)} />
    </Fragment>
  ));

const Block = memo((props: BlockProps) => {
  const block = ESSAY[props.blockIndex];
  const words = <Words blockIndex={props.blockIndex} time={props.time} />;
  if (block.kind === "title")
    return <h1 className="mb-32 font-serif text-[124px] leading-[1.1]">{words}</h1>;
  if (block.kind === "heading")
    return (
      <>
        <p className="mt-40 mb-24 text-center font-sans text-[64px] tracking-[0.5em] text-[#c4c4c4]">
          * * *
        </p>
        <h2 className="mb-20 font-serif text-[104px] leading-[1.15]">{words}</h2>
      </>
    );
  if (block.kind === "post")
    return (
      <figure className="mb-20 rounded-[44px] border-[3px] border-[#ececec] px-16 py-14">
        <figcaption className="mb-10 flex items-center gap-8 font-sans text-[56px] leading-tight">
          <img src="/post-neelnanda5.jpg" alt="" className="size-32 rounded-full" />
          <span>
            <span className="block font-semibold text-[#151515]">{block.author}</span>
            <span className="block text-[#8a8a8a]">@{block.handle}</span>
          </span>
        </figcaption>
        <blockquote className="font-sans text-[72px] leading-[1.4]">{words}</blockquote>
      </figure>
    );
  return (
    <p
      className={cn(
        "mb-20 text-justify font-serif text-[84px] leading-[1.45] hyphens-auto [hyphenate-limit-chars:10_4_4]",
        block.kind === "note" && "italic",
      )}
    >
      {words}
    </p>
  );
});

const getFocus = (time: number, centers: number[]) => {
  let total = 0;
  let weights = 0;
  for (let sample = 0; sample < CAMERA_SAMPLES; sample++) {
    const offset = ((sample / (CAMERA_SAMPLES - 1)) * 2 - 1) * 3 * CAMERA_SPREAD_SECONDS;
    const weight = Math.exp(-(offset * offset) / (2 * CAMERA_SPREAD_SECONDS ** 2));
    total += (centers[getWordAt(time + offset)] ?? 0) * weight;
    weights += weight;
  }
  return total / weights;
};

interface EssayPageProps {
  time: number;
  pageRef: RefObject<HTMLDivElement | null>;
  centers: number[];
}

export const EssayPage = (props: EssayPageProps) => {
  const focus = getFocus(props.time, props.centers);
  const credit = getProgress(props.time, NARRATION_SECONDS + 1.8, 1.2);
  return (
    <>
      <div
        ref={props.pageRef}
        className="absolute top-0 left-0 w-[1920px] px-[150px] pt-24 pb-[1400px] text-[#151515] will-change-transform"
        style={{
          transform: `translateY(${ANCHOR_Y - focus}px)`,
        }}
      >
        {ESSAY.map((_block, blockIndex) => (
          <Block
            key={blockIndex}
            blockIndex={blockIndex}
            time={getBlockTime(props.time, blockIndex)}
          />
        ))}
      </div>
      <div
        className="absolute inset-x-0 bottom-0 flex h-[420px] items-end justify-center bg-linear-to-t from-white from-60% pb-28"
        style={{ opacity: credit }}
      >
        <p className="font-sans text-[60px] text-[#8a8a8a]">
          <span className="font-medium text-[#151515]">Aiden Bai</span> · tla-ts.com/blog/cyber
        </p>
      </div>
    </>
  );
};
