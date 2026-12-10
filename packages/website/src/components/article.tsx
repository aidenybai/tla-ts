import { IconChevronSm } from "@pierre/icons";
import { Slider } from "@base-ui/react/slider";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { justifyParagraph } from "@/components/justify-paragraph";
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

const WAVE_STEP_COUNT = 12;
const WAVE_SECONDS = 0.7;
const LETTER_STAGGER_SECONDS = 0.03;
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

const getWaveStep = (elapsed: number) =>
  elapsed < 0.084
    ? Math.floor(elapsed / 0.042)
    : elapsed < 0.21
      ? 2 + Math.floor((elapsed - 0.084) / 0.042)
      : 5 + Math.floor((elapsed - 0.21) / 0.07);

const ArticleListen = (props: ListenProps) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPaused, setIsPaused] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const didSeekRef = useRef(false);
  useEffect(() => {
    const audio = audioRef.current;
    const main = audio?.closest("main");
    if (!hasStarted || !audio || !main) return;
    const elements = Array.from(main.querySelectorAll(READABLE_SELECTOR));
    let blocks = elements.map(getWordRanges);
    const unread = new Highlight();
    const preview = new Highlight();
    preview.priority = 1;
    const waves = Array.from({ length: WAVE_STEP_COUNT }, () => new Highlight());
    CSS.highlights.set("narration-unread", unread);
    CSS.highlights.set("narration-preview", preview);
    for (const [step, wave] of waves.entries()) CSS.highlights.set(`narration-wave-${step}`, wave);
    let readingRange: Range | undefined;
    let readingBlockIndex = -1;
    let hoveredWordIndex = -1;
    let lineTop = 0;
    let isFollowing = false;
    const forgetRange = () => {
      readingRange = undefined;
    };
    const readWordsAgain = () => {
      blocks = elements.map(getWordRanges);
      forgetRange();
    };
    const getNearestWordIndex = (blockIndex: number, event: MouseEvent) => {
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
      return nearestIndex;
    };
    const previewWord = (event: MouseEvent) => {
      const block = event.target instanceof Element && event.target.closest(READABLE_SELECTOR);
      hoveredWordIndex =
        block && block === elements[readingBlockIndex]
          ? getNearestWordIndex(readingBlockIndex, event)
          : -1;
    };
    const jumpToWord = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !getSelection()?.isCollapsed) return;
      if (event.target.closest("a, button")) return;
      const block = event.target.closest(READABLE_SELECTOR);
      const blockIndex = block ? elements.indexOf(block) : -1;
      const starts = props.words[blockIndex];
      if (!starts) return;
      audio.currentTime =
        starts[Math.min(getNearestWordIndex(blockIndex, event), starts.length - 1)];
      void audio.play().catch(() => undefined);
    };
    window.addEventListener("resize", forgetRange);
    main.addEventListener("click", jumpToWord);
    main.addEventListener("mousemove", previewWord);
    main.addEventListener("justify", readWordsAgain);
    main.toggleAttribute("data-listening", true);
    let frame = requestAnimationFrame(function update() {
      const time = audio.currentTime;
      const blockIndex = props.words.findLastIndex((starts) => starts[0] <= time);
      const starts = props.words[blockIndex] ?? [];
      const ranges = blocks[blockIndex] ?? [];
      const wordIndex = starts.findLastIndex((start) => start <= time);
      const range = ranges[wordIndex];
      readingBlockIndex = blockIndex;
      if (range && range !== readingRange) {
        if (readingRange) {
          const previous = readingRange.getBoundingClientRect();
          isFollowing = previous.bottom > 0 && previous.top < window.innerHeight;
        }
        readingRange = range;
        const bounds = range.getClientRects()[0] ?? range.getBoundingClientRect();
        const top = Math.round(bounds.top + window.scrollY);
        if (top !== lineTop && (isFollowing || didSeekRef.current)) {
          window.scrollBy({
            top: bounds.top + bounds.height / 2 - window.innerHeight / 2,
            behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
          });
        }
        didSeekRef.current = false;
        lineTop = top;
      }
      unread.clear();
      preview.clear();
      for (const wave of waves) wave.clear();
      if (!audio.paused) {
        for (let index = wordIndex; index >= 0 && starts[index] > time - 2; index--) {
          const word = ranges[index];
          if (!word) continue;
          for (let offset = word.startOffset; offset < word.endOffset; offset++) {
            const elapsed =
              time - starts[index] - LETTER_STAGGER_SECONDS * (offset - word.startOffset);
            if (elapsed >= WAVE_SECONDS) continue;
            const letter = new Range();
            letter.setStart(word.startContainer, offset);
            letter.setEnd(word.startContainer, offset + 1);
            (elapsed <= 0 ? unread : waves[getWaveStep(elapsed)]).add(letter);
          }
        }
        const nextWord = ranges[wordIndex + 1];
        if (nextWord) {
          const rest = new Range();
          rest.setStart(nextWord.startContainer, nextWord.startOffset);
          rest.setEnd(elements[blockIndex], elements[blockIndex].childNodes.length);
          unread.add(rest);
        }
        const hoveredWord = hoveredWordIndex > wordIndex && ranges[hoveredWordIndex];
        if (hoveredWord) preview.add(hoveredWord);
      }
      frame = requestAnimationFrame(update);
    });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", forgetRange);
      main.removeEventListener("click", jumpToWord);
      main.removeEventListener("mousemove", previewWord);
      main.removeEventListener("justify", readWordsAgain);
      main.removeAttribute("data-listening");
      CSS.highlights.delete("narration-unread");
      CSS.highlights.delete("narration-preview");
      for (const step of waves.keys()) CSS.highlights.delete(`narration-wave-${step}`);
    };
  }, [hasStarted, props.words]);

  return (
    <>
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

const JUSTIFIED_SELECTOR =
  "[data-article-body] > p, [data-article-body] > section > :is(p, aside), [data-article-body] > section > ol > li";

const ArticleBody = (props: PartProps) => {
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    let bodyWidth = 0;
    const observer = new ResizeObserver(() => {
      if (body.clientWidth === bodyWidth) return;
      bodyWidth = body.clientWidth;
      for (const paragraph of body.querySelectorAll<HTMLElement>(JUSTIFIED_SELECTOR)) {
        justifyParagraph(paragraph);
      }
      body.dispatchEvent(new Event("justify", { bubbles: true }));
    });
    void document.fonts.ready.then(() => observer.observe(body));
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={bodyRef} data-article-body className="mt-8 flex flex-col gap-4 [&>section]:mt-6">
      {props.children}
    </div>
  );
};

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
