import { IconChevronSm, IconX } from "@pierre/icons";
import { memo, useMemo, type ReactNode } from "react";
import { cn } from "cn";
import { MOST_START } from "@/hooks/use-start-scrub";
import type { Mark, Token } from "@/lib/site-data";
import type { LineNote } from "@/lib/run-worker";

const NO_STYLE = {};
const WORDS = /\s+|[A-Za-z_]\w*|\d+|[^\sA-Za-z_\d]+/g;
const MAX_JOINED_LENGTH = 32;

interface Word {
  text: string;
  style: Record<string, string>;
  column: number;
}

const getWords = (tokens: Token[]) =>
  tokens
    .flatMap((token) =>
      (token.content.match(WORDS) ?? []).map((text) => ({ text, style: token.style })),
    )
    .reduce<Word[]>((words, word) => {
      const last = words.at(-1);
      words.push({ ...word, column: last ? last.column + last.text.length : 0 });
      return words;
    }, []);

interface LineNumberProps {
  number: number;
  isOnTint?: boolean;
}

export const LineNumber = memo((props: LineNumberProps) => (
  <span
    aria-hidden
    className={cn(
      "block min-w-[3ch] shrink-0 text-right select-none",
      props.isOnTint ? "text-foreground" : "text-faint",
    )}
  >
    {props.number}
  </span>
));

interface CodeWordsProps {
  tokens: Token[];
  marks?: Mark[];
  hoveredName?: string;
  isHighlighted?: boolean;
  isJoined?: boolean;
  isScrubbable?: boolean;
  colors?: Record<string, string>;
}

const CodeWords = memo((props: CodeWordsProps) => {
  const words = getWords(props.tokens).map((word) => {
    const marks = (props.marks ?? []).filter(
      (mark) => mark.start <= word.column && word.column < mark.end,
    );
    const isHovered = marks.some((mark) => mark.name === props.hoveredName);
    const name = isHovered ? props.hoveredName : props.isHighlighted && marks.at(0)?.name;
    const color = !/^\s/.test(word.text) && name && props.colors?.[name];
    const strength = marks.at(0)?.name === props.hoveredName ? 28 : 12;
    const tint: Record<string, string> = isHovered
      ? { "--tint-fill": `color-mix(in srgb, ${color} ${strength}%, transparent)` }
      : { "--tint": `${color}` };
    return { ...word, region: marks.at(0)?.name, tint: color ? tint : undefined };
  });
  const spans = words.map((word, index) => {
    if (/^\s/.test(word.text)) return word.text;
    const edges = [
      words[index + 1]?.tint === undefined && "2px 0 0 var(--tint-fill)",
      words[index - 1]?.tint === undefined && "-2px 0 0 var(--tint-fill)",
    ].filter(Boolean);
    const isScrub = props.isScrubbable && /^\d+$/.test(word.text);
    return (
      <span
        key={isScrub ? word.column : `${word.column}:${word.text}`}
        data-token
        data-scrub={isScrub ? word.column : undefined}
        role={isScrub ? "spinbutton" : undefined}
        tabIndex={isScrub ? 0 : undefined}
        aria-label={isScrub ? word.region : undefined}
        aria-valuenow={isScrub ? Number(word.text) : undefined}
        aria-valuemin={isScrub ? 0 : undefined}
        aria-valuemax={isScrub ? MOST_START : undefined}
        data-region={word.region}
        data-tint={word.tint && ""}
        style={{
          ...word.style,
          ...word.tint,
          boxShadow: word.tint && edges.length > 0 ? edges.join(", ") : undefined,
        }}
        className={cn(
          "inline-block rounded-xs leading-[1.35] text-(--token-light) dark:text-(--token-dark)",
          props.isJoined && "max-w-full wrap-anywhere",
          isScrub &&
            "cursor-ew-resize touch-none underline decoration-faint decoration-dotted underline-offset-[3px] outline-none select-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-faint focus-visible:outline-solid",
        )}
      >
        {word.text}
      </span>
    );
  });
  if (!props.isJoined) return spans;
  return words
    .reduce<number[][]>((runs, word, index) => {
      const run = runs.at(-1);
      if (run && !/^\s/.test(word.text) && !/^\s/.test(words[run[0]].text)) run.push(index);
      else runs.push([index]);
      return runs;
    }, [])
    .map((run) => {
      const length = run.reduce((sum, index) => sum + words[index].text.length, 0);
      return run.length > 1 && length <= MAX_JOINED_LENGTH ? (
        <span key={words[run[0]].column} className="inline-block max-w-full">
          {run.map((index) => spans[index])}
        </span>
      ) : (
        run.map((index) => spans[index])
      );
    });
});

interface CodeLineProps {
  tokens: Token[];
  number?: number;
  isNumberHidden?: boolean;
  note?: LineNote;
  aside?: ReactNode;
  isActive?: boolean;
  isDimmed?: boolean;
  isWrapped?: boolean;
  marks?: Mark[];
  hoveredName?: string;
  isHighlighted?: boolean;
  isScrubbable?: boolean;
  colors?: Record<string, string>;
  className?: string;
}

const isSameLine = (previous: CodeLineProps, next: CodeLineProps) =>
  previous.number === next.number &&
  previous.isNumberHidden === next.isNumberHidden &&
  previous.note === next.note &&
  previous.aside === next.aside &&
  previous.isActive === next.isActive &&
  previous.isDimmed === next.isDimmed &&
  previous.isWrapped === next.isWrapped &&
  previous.hoveredName === next.hoveredName &&
  previous.isHighlighted === next.isHighlighted &&
  previous.isScrubbable === next.isScrubbable &&
  previous.colors === next.colors &&
  previous.className === next.className &&
  previous.tokens.length === next.tokens.length &&
  previous.tokens.every((token, index) => {
    const other = next.tokens[index];
    const names = Object.keys(token.style);
    return (
      token.content === other.content &&
      names.length === Object.keys(other.style).length &&
      names.every((name) => token.style[name] === other.style[name])
    );
  }) &&
  previous.marks?.length === next.marks?.length &&
  (previous.marks ?? []).every((mark, index) => {
    const other = next.marks?.[index];
    return mark.name === other?.name && mark.start === other.start && mark.end === other.end;
  });

export const CodeLine = memo(
  (props: CodeLineProps) => (
    <span
      data-line={props.number}
      className={cn(
        "flex min-h-[1.7em] gap-x-4 max-sm:flex-wrap",
        props.isActive && "bg-muted shadow-[inset_2px_0_0_var(--foreground)]",
        props.note?.tone === "danger" &&
          "bg-destructive/10 shadow-[inset_2px_0_0_var(--destructive)] forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-solid",
        props.className,
      )}
    >
      {props.number !== undefined && !props.isNumberHidden && (
        <LineNumber
          number={props.number}
          isOnTint={props.isActive || props.note?.tone === "danger"}
        />
      )}
      <span
        className={cn(
          "min-w-0 flex-1",
          props.note && "max-sm:basis-full",
          props.isDimmed && "opacity-40",
          props.isWrapped === false
            ? "whitespace-pre"
            : "pl-[2ch] -indent-[2ch] break-words whitespace-pre-wrap *:indent-0",
        )}
      >
        <CodeWords
          tokens={props.tokens}
          marks={props.marks}
          hoveredName={props.hoveredName}
          isHighlighted={props.isHighlighted}
          isJoined={props.isWrapped !== false}
          isScrubbable={props.isScrubbable}
          colors={props.colors}
        />
      </span>
      {props.aside}
      {props.note && (
        <span
          className={cn(
            "flex max-w-1/2 shrink-0 items-center gap-1 self-start max-sm:ml-auto max-sm:max-w-full transition-opacity duration-200 ease-out starting:opacity-0",
            props.note.tone === "danger" ? "text-foreground" : "text-faint",
          )}
        >
          {props.note.tone === "danger" && <IconX className="shrink-0 text-destructive" />}
          <span className="truncate">{props.note.text}</span>
        </span>
      )}
    </span>
  ),
  isSameLine,
);

interface CodeCommentProps {
  text: string;
  hasGutter?: boolean;
  className?: string;
}

export const CodeComment = (props: CodeCommentProps) => {
  const tokens = useMemo(() => [{ content: props.text, style: NO_STYLE }], [props.text]);
  return (
    <span className={cn("flex min-h-[1.7em] gap-x-4", props.className)}>
      {props.hasGutter && <span className="min-w-[3ch] shrink-0" />}
      <span data-comment className="min-w-0 flex-1 break-words whitespace-pre-wrap">
        <CodeWords tokens={tokens} />
      </span>
    </span>
  );
};

interface CodeFoldProps {
  lineCount: number;
  isOpen: boolean;
  hasGutter?: boolean;
  isDisabled?: boolean;
  onPointerEnter?: () => void;
  onToggle: () => void;
  className?: string;
}

export const CodeFold = (props: CodeFoldProps) => (
  <button
    type="button"
    aria-expanded={props.isOpen}
    disabled={props.isDisabled}
    onPointerEnter={props.onPointerEnter}
    onClick={props.onToggle}
    className={cn(
      "relative flex min-h-[1.7em] w-full cursor-pointer items-center rounded-sm pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2.5 text-left outline-none transition-colors duration-150 ease-out hover:text-foreground focus-visible:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default",
      props.hasGutter ? "gap-x-4" : "gap-x-2",
      props.className,
    )}
  >
    <span
      data-token={props.isDisabled ? undefined : ""}
      className={cn("flex shrink-0 justify-end", props.hasGutter && "min-w-[3ch]")}
    >
      <IconChevronSm
        className={cn(
          "size-3 transition-transform duration-150 ease-out",
          !props.isOpen && "-rotate-90",
          props.isDisabled && "invisible",
        )}
      />
    </span>
    <span data-token>
      {props.isOpen ? "Hide" : "Show"} {props.lineCount.toLocaleString("en-US")}{" "}
      {props.lineCount === 1 ? "line" : "lines"} of runtime code
    </span>
  </button>
);
