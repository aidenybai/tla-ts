import { IconChevronSm } from "@pierre/icons";
import { Slider } from "@base-ui/react/slider";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { PlayPauseIcon } from "@/components/play-pause-icon";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { ScrollFade } from "@/components/scroll-fade";
import { getSectionId } from "@/lib/section-id";
import { createPartsContext } from "@/lib/utils";

const ACTIVE_OFFSET_PX = 96;

const NAVIGATION_LINK_CLASS_NAME =
  "rounded-xs text-sm text-faint transition-colors duration-150 ease-out hover:text-prose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

interface PartProps {
  children: ReactNode;
}

const ArticleRoot = (props: PartProps) => (
  <main className="relative mx-auto max-w-[644px] px-6 py-16 text-prose sm:py-28">
    <ScrollFade />
    {props.children}
  </main>
);

const ArticleNavigation = (props: PartProps) => (
  <aside
    aria-label="Page navigation"
    className="flex flex-col gap-20 max-lg:mb-8 lg:fixed lg:top-28 lg:left-[calc(50%-498px)] lg:w-40"
  >
    {props.children}
  </aside>
);

const ArticleHome = () => (
  <a
    href="/"
    className={cn(
      NAVIGATION_LINK_CLASS_NAME,
      "-my-3 flex items-center gap-1 self-start py-3 lg:leading-8",
    )}
  >
    <IconChevronSm className="size-3.5 shrink-0 rotate-90" />
    Home
  </a>
);

interface ContentsState {
  activeId: string | undefined;
  setActiveId: (sectionId: string) => void;
}

const contentsContext = createPartsContext<ContentsState>("Article.Contents");

const ArticleContents = (props: PartProps) => {
  const [activeId, setActiveId] = useState<string>();
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const headings = Array.from(listRef.current?.querySelectorAll("a") ?? []).flatMap((link) => {
      const heading = document.getElementById(decodeURIComponent(link.hash.slice(1)));
      return heading ? [heading] : [];
    });
    const updateActiveId = () => {
      const isAtPageEnd =
        Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
      setActiveId(
        (isAtPageEnd
          ? headings.at(-1)
          : headings.findLast((heading) => heading.getBoundingClientRect().top <= ACTIVE_OFFSET_PX)
        )?.id,
      );
    };
    window.addEventListener("scroll", updateActiveId, { passive: true });
    window.addEventListener("resize", updateActiveId);
    updateActiveId();
    return () => {
      window.removeEventListener("scroll", updateActiveId);
      window.removeEventListener("resize", updateActiveId);
    };
  }, []);

  return (
    <contentsContext.PartsContext value={{ activeId, setActiveId }}>
      <nav
        aria-label="Table of contents"
        className="max-h-[calc(100dvh-18rem)] overflow-y-auto overscroll-contain max-lg:hidden"
      >
        <ol ref={listRef} className="flex flex-col">
          {props.children}
        </ol>
      </nav>
    </contentsContext.PartsContext>
  );
};

interface ContentsLinkProps {
  children: string;
}

const ArticleContentsLink = (props: ContentsLinkProps) => {
  const contents = contentsContext.useParts();
  const sectionId = getSectionId(props.children);
  const isActive = contents.activeId === sectionId;
  return (
    <li>
      <a
        href={`#${sectionId}`}
        aria-current={isActive ? "location" : undefined}
        onClick={() => contents.setActiveId(sectionId)}
        className={cn(
          NAVIGATION_LINK_CLASS_NAME,
          "flex min-h-7 items-center py-1 font-medium text-balance aria-[current]:text-foreground",
        )}
      >
        {props.children}
      </a>
    </li>
  );
};

const ArticleTitle = (props: PartProps) => (
  <h1 className="font-pixel text-[22px]/8 text-foreground">{props.children}</h1>
);

interface BylineProps {
  author: string;
  authorHref: string;
  date: string;
  readTime: string;
  children: string;
}

const ArticleByline = (props: BylineProps) => (
  <p className="mt-2 text-sm text-faint">
    <Link href={props.authorHref}>{props.author}</Link>
    {" · "}
    <time dateTime={props.date}>{props.children}</time>
    {" · "}
    {props.readTime}
  </p>
);

const formatTime = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const MARKER_CLASS_NAME =
  "pointer-events-none absolute top-0 left-0 -skew-x-6 rounded-[3px_9px_4px_10px] bg-reading opacity-0 mix-blend-multiply filter-[url(#reading-brush)] transition-[translate,width,height] duration-100 ease-out motion-reduce:transition-none dark:mix-blend-normal";
const READING_WORD_CLASS_NAME =
  "inline-block text-foreground [text-decoration:inherit] transition-[scale,color] duration-150 ease-out motion-reduce:transition-none";
const READING_WORD_SCALE = 1.3;
const READABLE_SELECTOR =
  "main > h1, [data-article-body] > p, [data-article-body] > section > :is(h2, p, aside), [data-article-body] > section > ol > li, [data-article-body] tbody tr";

interface ListenProps {
  src: string;
  duration: number;
  /** The second of the narration at which each word of each readable block starts, in page order. */
  words: number[][];
}

const getWordRanges = (block: Element) => {
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(".sr-only, [aria-hidden]")) continue;
    for (const match of (node.textContent ?? "").matchAll(/\S+/g)) {
      const trimmed = match[0].replace(/^[(“‘]+/, "").replace(/[.,:;!?”’]+$/, "");
      const word =
        (trimmed.endsWith(")") && !trimmed.includes("(") ? trimmed.slice(0, -1) : trimmed) ||
        match[0];
      const start = match.index + match[0].indexOf(word);
      const range = new Range();
      range.setStart(node, start);
      range.setEnd(node, start + word.length);
      ranges.push(range);
    }
  }
  return ranges;
};

const unwrapWord = (word: HTMLSpanElement, range: Range) => {
  const text = word.firstChild;
  if (!text) return;
  word.replaceWith(text);
  range.selectNodeContents(text);
};

const ArticleListen = (props: ListenProps) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPaused, setIsPaused] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const didSeekRef = useRef(false);
  const markerRef = useRef<HTMLSpanElement>(null);
  const wrappedMarkerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const audio = audioRef.current;
    const markers = [markerRef.current, wrappedMarkerRef.current].filter(
      (marker) => marker !== null,
    );
    const main = audio?.closest("main");
    if (!hasStarted || !audio || !main) return;
    const elements = Array.from(main.querySelectorAll(READABLE_SELECTOR));
    const blocks = elements.map(getWordRanges);
    let readingRange: Range | undefined;
    let readingWord: HTMLSpanElement | undefined;
    let leavingRange: Range | undefined;
    let leavingWord: HTMLSpanElement | undefined;
    let markerTop = 0;
    let isFollowing = false;
    const forgetRange = () => {
      if (readingWord && readingRange) unwrapWord(readingWord, readingRange);
      if (leavingWord && leavingRange) unwrapWord(leavingWord, leavingRange);
      readingRange = undefined;
      readingWord = undefined;
      leavingWord = undefined;
    };
    const jumpToWord = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !getSelection()?.isCollapsed) return;
      if (event.target.closest("a, button")) return;
      const block = event.target.closest(READABLE_SELECTOR);
      const blockIndex = block ? elements.indexOf(block) : -1;
      const starts = props.words[blockIndex];
      if (!starts) return;
      let nearestIndex = 0;
      let nearestDistance = Infinity;
      for (const [wordIndex, range] of blocks[blockIndex].entries()) {
        const bounds = range.getBoundingClientRect();
        const distance = Math.hypot(
          Math.max(bounds.left - event.clientX, 0, event.clientX - bounds.right),
          Math.max(bounds.top - event.clientY, 0, event.clientY - bounds.bottom),
        );
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestIndex = wordIndex;
        }
      }
      audio.currentTime = starts[Math.min(nearestIndex, starts.length - 1)];
      void audio.play().catch(() => undefined);
    };
    window.addEventListener("resize", forgetRange);
    main.addEventListener("click", jumpToWord);
    main.toggleAttribute("data-listening", true);
    let frame = requestAnimationFrame(function update() {
      const time = audio.currentTime;
      const blockIndex = props.words.findLastIndex((starts) => starts[0] <= time);
      const range =
        blocks[blockIndex]?.[props.words[blockIndex].findLastIndex((start) => start <= time)];
      if (range && range !== readingRange) {
        if (readingRange) {
          const previous = readingRange.getBoundingClientRect();
          isFollowing = previous.bottom > 0 && previous.top < window.innerHeight;
        }
        if (leavingWord && leavingRange) unwrapWord(leavingWord, leavingRange);
        leavingRange = readingRange;
        leavingWord = readingWord;
        if (leavingWord) {
          leavingWord.style.scale = "";
          leavingWord.classList.remove("text-foreground");
        }
        readingRange = range;
        const lines: DOMRect[] = [];
        for (const piece of range.getClientRects()) {
          const line = lines.at(-1);
          if (line && Math.abs(line.top - piece.top) < line.height / 2) {
            lines[lines.length - 1] = new DOMRect(
              Math.min(line.left, piece.left),
              line.top,
              Math.max(line.right, piece.right) - Math.min(line.left, piece.left),
              line.height,
            );
          } else lines.push(piece);
        }
        const bounds = lines[0] ?? range.getBoundingClientRect();
        const origin = main.getBoundingClientRect();
        const top = Math.round(bounds.top - origin.top) - 2;
        const isNewLine = top !== markerTop;
        if (isNewLine && (isFollowing || didSeekRef.current)) {
          window.scrollBy({
            top: bounds.top + bounds.height / 2 - window.innerHeight / 2,
            behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
          });
        }
        didSeekRef.current = false;
        markerTop = top;
        readingWord = lines.length === 1 ? document.createElement("span") : undefined;
        const growth = readingWord ? READING_WORD_SCALE - 1 : 0;
        for (const [lineIndex, marker] of markers.entries()) {
          const line = lineIndex === 0 ? bounds : lines[lineIndex];
          marker.style.opacity = line ? "1" : "0";
          if (!line) continue;
          marker.style.transition = isNewLine || lineIndex > 0 ? "none" : "";
          marker.style.translate = `${line.left - origin.left - 4 - (line.width * growth) / 2}px ${Math.round(line.top - origin.top) - 2 - (line.height * growth) / 2}px`;
          marker.style.width = `${line.width * (1 + growth) + 8}px`;
          marker.style.height = `${line.height * (1 + growth) + 4}px`;
        }
        if (readingWord) {
          readingWord.className = READING_WORD_CLASS_NAME;
          range.surroundContents(readingWord);
          readingWord.getBoundingClientRect();
          readingWord.style.scale = String(READING_WORD_SCALE);
        }
      }
      frame = requestAnimationFrame(update);
    });
    return () => {
      cancelAnimationFrame(frame);
      forgetRange();
      window.removeEventListener("resize", forgetRange);
      main.removeEventListener("click", jumpToWord);
      main.removeAttribute("data-listening");
    };
  }, [hasStarted, props.words]);

  useEffect(() => {
    audioRef.current?.closest("main")?.toggleAttribute("data-narrating", !isPaused);
  }, [isPaused]);

  return (
    <>
      <span ref={markerRef} aria-hidden className={MARKER_CLASS_NAME} />
      <span ref={wrappedMarkerRef} aria-hidden className={MARKER_CLASS_NAME} />
      <svg aria-hidden className="absolute size-0">
        <filter id="reading-brush" x="-10%" y="-30%" width="120%" height="160%">
          <feTurbulence type="fractalNoise" baseFrequency="0.03 0.35" numOctaves="2" seed="4" />
          <feDisplacementMap in="SourceGraphic" scale="5" />
        </filter>
      </svg>
      <div
        className={cn(
          "mt-4 flex items-center gap-3",
          hasStarted &&
            "sticky top-3 z-40 -mx-2 rounded-xl bg-background/85 px-2 py-1 backdrop-blur-sm",
        )}
      >
        <audio
          ref={audioRef}
          src={props.src}
          preload="none"
          onPlay={() => {
            setIsPaused(false);
            setHasStarted(true);
          }}
          onPause={() => setIsPaused(true)}
          onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        />
        <Button
          onClick={() => {
            if (isPaused) void audioRef.current?.play().catch(() => undefined);
            else audioRef.current?.pause();
          }}
        >
          <span data-icon="inline-start" className="flex">
            <PlayPauseIcon isPaused={isPaused} />
          </span>
          {isPaused ? "Listen" : "Pause"}
          {!hasStarted && (
            <span className="text-faint tabular-nums">{formatTime(props.duration)}</span>
          )}
        </Button>
        {hasStarted && (
          <>
            <Slider.Root
              value={currentTime}
              max={props.duration}
              step={5}
              largeStep={30}
              onValueChange={(value) => {
                if (audioRef.current) audioRef.current.currentTime = value;
                didSeekRef.current = true;
                setCurrentTime(value);
              }}
              className="min-w-0 flex-1 transition-opacity duration-150 ease-out motion-reduce:transition-none starting:opacity-0"
            >
              <Slider.Control className="flex h-8 cursor-pointer touch-none items-center">
                <Slider.Track className="h-1 w-full rounded-full bg-border">
                  <Slider.Indicator className="rounded-full bg-foreground" />
                  <Slider.Thumb
                    getAriaLabel={() => "Seek"}
                    getAriaValueText={(_formattedValue, value) => formatTime(value)}
                    className="size-3 rounded-full bg-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-faint"
                  />
                </Slider.Track>
              </Slider.Control>
            </Slider.Root>
            <span className="text-sm text-faint tabular-nums">
              {formatTime(currentTime)} / {formatTime(props.duration)}
            </span>
          </>
        )}
      </div>
    </>
  );
};

const ArticleBody = (props: PartProps) => (
  <div
    data-article-body
    className="mt-8 flex flex-col gap-4 max-sm:[&_aside]:text-wrap max-sm:[&_aside]:hyphens-auto max-sm:[&>p]:text-wrap max-sm:[&>p]:hyphens-auto max-sm:[&>section>p]:text-wrap max-sm:[&>section>p]:hyphens-auto [&>section]:mt-6"
  >
    {props.children}
  </div>
);

const ArticleAside = (props: PartProps) => (
  <aside className="border-l-2 pl-4 text-pretty text-muted-foreground">{props.children}</aside>
);

export const Article = {
  Root: ArticleRoot,
  Navigation: ArticleNavigation,
  Home: ArticleHome,
  Contents: ArticleContents,
  ContentsLink: ArticleContentsLink,
  Title: ArticleTitle,
  Byline: ArticleByline,
  Body: ArticleBody,
  Listen: ArticleListen,
  Aside: ArticleAside,
};
