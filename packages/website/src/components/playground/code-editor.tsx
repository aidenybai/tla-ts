import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { BUILT_OUTPUT_LINES } from "@/lib/compilation";
import { getLineHoveredName, getLineMarks } from "@/lib/line-marks";
import type { Mark, Token } from "@/lib/site-data";
import { CodeLine, LineNumber } from "@/components/code-line";

const LINE_HEIGHT_EM = 1.7;
const OVERSCAN_LINES = 20;

type TabHint = "hidden" | "indents" | "leaves";

interface CodeEditorProps {
  label: string;
  value: string;
  tokens: Token[][];
  onChange: (value: string) => void;
  marks: Mark[];
  hoveredName: string | undefined;
  isHighlighted: boolean;
  focusedNames: string[];
  colors: Record<string, string>;
  onHover: (name: string | undefined) => void;
  scrollRef: RefObject<HTMLElement | null>;
}

export const CodeEditor = (props: CodeEditorProps) => {
  const characterRef = useRef<HTMLSpanElement>(null);
  const keysId = useId();
  const [shown, setShown] = useState({ first: 0, end: BUILT_OUTPUT_LINES });
  const [tabHint, setTabHint] = useState<TabHint>("hidden");
  const [isKeyboardFocused, setIsKeyboardFocused] = useState(false);
  const isPointerDownRef = useRef(false);
  const lines = useMemo(() => props.value.split("\n"), [props.value]);
  const lineMarks = useMemo(() => getLineMarks(lines, props.marks), [lines, props.marks]);
  const scrollRef = props.scrollRef;
  useEffect(() => {
    const scroller = scrollRef.current;
    const character = characterRef.current;
    if (scroller === null || character === null) return;
    const show = () => {
      const lineHeight = character.offsetHeight;
      const first = Math.max(0, Math.floor(scroller.scrollTop / lineHeight) - OVERSCAN_LINES);
      const end =
        Math.ceil((scroller.scrollTop + scroller.clientHeight) / lineHeight) + OVERSCAN_LINES;
      setShown((previous) =>
        previous.first === first && previous.end === end ? previous : { first, end },
      );
    };
    const observer = new ResizeObserver(show);
    observer.observe(scroller);
    observer.observe(character);
    scroller.addEventListener("scroll", show, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", show);
    };
  }, [scrollRef]);
  const first = Math.min(shown.first, lines.length);
  const shownLines = lines.slice(first, shown.end).map((_line, index) => first + index);
  return (
    <>
      <div className="flex min-h-full w-max min-w-full gap-4 font-mono text-[13px]/[1.7] text-foreground pointer-coarse:text-[16px]/[1.7]">
        <span ref={characterRef} aria-hidden className="invisible absolute">
          0
        </span>
        <div
          style={{
            paddingTop: `${first * LINE_HEIGHT_EM}em`,
            minWidth: `${Math.max(3, String(lines.length).length)}ch`,
          }}
          className="shrink-0"
        >
          {shownLines.map((index) => (
            <LineNumber key={index} number={index + 1} />
          ))}
        </div>
        <div className="grid flex-1">
          <span aria-hidden className="invisible whitespace-pre [grid-area:1/1]">
            {props.value}{" "}
          </span>
          <code
            aria-hidden
            style={{ paddingTop: `${first * LINE_HEIGHT_EM}em` }}
            className="pointer-events-none [grid-area:1/1]"
          >
            {shownLines.map((index) => (
              <CodeLine
                key={index}
                number={index + 1}
                isNumberHidden
                tokens={props.tokens[index]}
                isWrapped={false}
                marks={lineMarks[index]}
                hoveredName={getLineHoveredName(lineMarks[index], props.hoveredName)}
                isHighlighted={props.isHighlighted}
                isDimmed={
                  props.focusedNames.length > 0 &&
                  !lineMarks[index].some((mark) => props.focusedNames.includes(mark.name))
                }
                colors={props.colors}
                className="w-max"
              />
            ))}
          </code>
          <textarea
            aria-label={props.label}
            aria-describedby={keysId}
            value={props.value}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            onChange={(event) => props.onChange(event.currentTarget.value)}
            data-keyboard-focused={isKeyboardFocused ? "" : undefined}
            onPointerDown={() => {
              isPointerDownRef.current = true;
            }}
            onFocus={() => setIsKeyboardFocused(!isPointerDownRef.current)}
            onBlur={() => {
              isPointerDownRef.current = false;
              setIsKeyboardFocused(false);
              setTabHint("hidden");
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") return setTabHint("leaves");
              if (event.key !== "Tab") return setTabHint("hidden");
              if (event.shiftKey || tabHint === "leaves") return;
              event.preventDefault();
              const textarea = event.currentTarget;
              textarea.setRangeText("  ", textarea.selectionStart, textarea.selectionEnd, "end");
              props.onChange(textarea.value);
              setTabHint("indents");
            }}
            onPointerMove={(event) => {
              const character = characterRef.current;
              if (character === null) return;
              const box = event.currentTarget.getBoundingClientRect();
              const size = character.getBoundingClientRect();
              const lineIndex = Math.floor((event.clientY - box.top) / size.height);
              const column = Math.floor((event.clientX - box.left) / size.width);
              props.onHover(
                column < (lines[lineIndex]?.length ?? 0)
                  ? lineMarks[lineIndex].find((mark) => mark.start <= column && column < mark.end)
                      ?.name
                  : undefined,
              );
            }}
            onPointerLeave={() => props.onHover(undefined)}
            className="resize-none overflow-hidden bg-transparent whitespace-pre text-transparent caret-foreground outline-none [grid-area:1/1] selection:bg-foreground/15"
          />
        </div>
      </div>
      <p id={keysId} className="sr-only">
        Tab indents. Press Escape, then Tab, to leave the editor.
      </p>
      <div className="pointer-events-none sticky bottom-0 left-0 z-10 h-0">
        <p
          role="status"
          className="absolute bottom-0 left-0 rounded-md bg-foreground px-2 py-1 text-xs whitespace-nowrap text-background empty:hidden"
        >
          {tabHint === "indents" && "Tab indents. Press Esc, then Tab, to leave the editor."}
          {tabHint === "leaves" && "Tab now leaves the editor."}
        </p>
      </div>
    </>
  );
};
