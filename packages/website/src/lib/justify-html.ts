import { addHyphenation, addKerning, prepare } from "fast-justify";
import { hyphenate } from "fast-justify/english";
import { renderStatic } from "fast-justify/static";
import { UnsupportedProseError } from "./errors";
import { type FontName, measureText } from "./measure-text";

const MIN_WIDTH = 240;
const MAX_WIDTH = 596;
const CODE_EDGES = 10;
const TOKEN = /<(\/?)([a-z]+)[^>]*>|([^<]+)/g;
const ENTITY = /&(amp|lt|gt|quot|#x27);/g;
const ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["#x27", "'"],
]);
const FONT_NAMES = new Map<string, FontName | undefined>([
  ["a", undefined],
  ["em", "italic"],
  ["strong", "bold"],
  ["code", "code"],
]);

interface ProseRun {
  text: string;
  style: FontName;
  open: string;
  close: string;
  end: number;
}

const getRuns = (html: string, isItalic: boolean) => {
  const runs: ProseRun[] = [];
  const opened: string[] = [];
  const fontNames: FontName[] = [];
  let end = 0;
  for (const token of html.matchAll(TOKEN)) {
    if (token[3] === undefined) {
      if (!FONT_NAMES.has(token[2])) {
        throw new UnsupportedProseError(`Justified prose can't hold <${token[2]}>.`);
      }
      const fontName = FONT_NAMES.get(token[2]);
      if (token[1]) {
        opened.pop();
        if (fontName) fontNames.pop();
      } else {
        opened.push(token[0]);
        if (fontName) fontNames.push(fontName);
      }
      continue;
    }
    const source = token[3].replace(ENTITY, (_entity, name: string) => ENTITIES.get(name) ?? "");
    const style = fontNames.at(-1) ?? (isItalic ? "italic" : "regular");
    end += source.length;
    runs.push({
      text: style === "code" ? source.replace(/ /g, " ").replace(/-/g, "‑") : source,
      style,
      open: opened.join(""),
      close: opened
        .toReversed()
        .map((tag) => `</${tag.slice(1, tag.search(/[ >]/))}>`)
        .join(""),
      end,
    });
  }
  return runs;
};

/** The paragraph set once for every width, shown by container queries. */
export const justifyHtml = (html: string, isItalic: boolean) => {
  const runs = getRuns(html, isItalic);
  const getRun = (offset: number) => runs.find((run) => offset < run.end) ?? runs[runs.length - 1];
  const measure = (text: string, run: ProseRun | undefined) =>
    run?.style === "code"
      ? measureText(text.replace(/ /g, " ").replace(/‑/g, "-"), run.style) +
        (runs.some((run) => run.style === "code" && run.text === text) ? CODE_EDGES : 0)
      : measureText(text, run?.style ?? "regular");
  const words = prepare(
    runs.map((run) => ({ text: run.text, style: run })),
    measure,
  );
  const starts = words.starts ?? [];
  const hyphenated = addHyphenation(
    words,
    (word, wordIndex) => (getRun(starts[wordIndex]).style === "code" ? [word] : hyphenate(word)),
    measure,
  );
  const prepared = addKerning(hyphenated, (text, wordIndex) => {
    const run = getRun(starts[wordIndex] + words.words[wordIndex].length - 1);
    return run === getRun(starts[wordIndex + 1]) ? measureText(text, run.style) : 0;
  });

  return renderStatic(prepared, MIN_WIDTH, MAX_WIDTH, {
    renderRun: (text, run) =>
      run === undefined
        ? text
        : run.open +
          (run.style === "code" ? text.replace(/\u00A0/g, " ").replace(/\u2011/g, "-") : text) +
          run.close,
  });
};
