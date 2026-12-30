import { IconChevronSm } from "@pierre/icons";
import { type ReactNode, use, useEffect, useId, useRef, useState } from "react";
import { cn } from "cn";
import {
  getChapter,
  getClock,
  type MediaChapter,
  MediaClock,
  MediaMuteChip,
  MediaPlayChip,
  MediaSeekBar,
  MediaSpeedChip,
} from "@/components/media-controls";
import { PlayPauseIcon } from "@/components/play-pause-icon";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { ScrollFade } from "@/components/scroll-fade";
import { justifyContext } from "@/lib/justify-context";
import { getSectionId } from "@/lib/section-id";
import { createPartsContext } from "@/lib/utils";

const ACTIVE_OFFSET_PX = 96;

const NAVIGATION_LINK_CLASS_NAME =
  "rounded-xs text-sm text-faint transition-colors duration-150 ease-out hover:text-prose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint";

interface PartProps {
  children: ReactNode;
}

const ArticleRoot = (props: PartProps) => (
  <main className="mx-auto max-w-[644px] px-[24px] py-16 wrap-anywhere text-prose sm:py-28">
    <ScrollFade />
    {props.children}
  </main>
);

const ArticleNavigation = (props: PartProps) => (
  <aside
    aria-label="Page navigation"
    className="z-10 flex flex-col gap-20 max-lg:relative max-lg:mb-8 max-lg:flex-row max-lg:flex-wrap max-lg:items-center max-lg:justify-between max-lg:gap-x-4 max-lg:gap-y-2 lg:fixed lg:top-28 lg:left-[calc(50%-498px)] lg:w-40"
  >
    {props.children}
  </aside>
);

interface BackProps {
  href: string;
  children: string;
}

const ArticleBack = (props: BackProps) => (
  <a
    href={props.href}
    className={cn(
      NAVIGATION_LINK_CLASS_NAME,
      "-my-3 flex items-center gap-1 self-start py-3 lg:leading-8",
    )}
  >
    <IconChevronSm className="size-3.5 shrink-0 rotate-90" />
    {props.children}
  </a>
);

interface ContentsState {
  activeId: string | undefined;
  setActiveId: (sectionId: string) => void;
}

const contentsContext = createPartsContext<ContentsState>("Article.Contents");

const ArticleContents = (props: PartProps) => {
  const [activeId, setActiveId] = useState<string>();
  const [isOpen, setIsOpen] = useState(false);
  const navigationId = useId();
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
    <contentsContext.PartsContext
      value={{
        activeId,
        setActiveId: (sectionId) => {
          setActiveId(sectionId);
          setIsOpen(false);
        },
      }}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={navigationId}
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          NAVIGATION_LINK_CLASS_NAME,
          "-my-3 flex cursor-pointer items-center gap-1 py-3 lg:hidden",
        )}
      >
        Contents
        <IconChevronSm className={cn("size-3.5 shrink-0", isOpen && "rotate-180")} />
      </button>
      <nav
        id={navigationId}
        aria-label="Table of contents"
        className={cn(
          "max-lg:basis-full lg:max-h-[calc(100dvh-18rem)] lg:overflow-y-auto lg:overscroll-contain",
          !isOpen && "max-lg:hidden",
        )}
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
          "flex min-h-7 items-center py-1 font-medium text-balance aria-[current]:text-foreground forced-colors:aria-[current]:underline pointer-coarse:min-h-11",
        )}
      >
        {props.children}
      </a>
    </li>
  );
};

const ArticleTitle = (props: PartProps) => (
  <h1 className="font-serif text-[22px]/8 text-foreground">{props.children}</h1>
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

const INTRODUCTION: MediaChapter = { title: "Introduction", startsAt: 0 };

interface ListenProps {
  src: string;
  duration: number;
  /** The sections that the recording reads after its introduction, by their titles. */
  chapters: MediaChapter[];
}

const ArticleListen = (props: ListenProps) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const [isPaused, setIsPaused] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [isWaiting, setIsWaiting] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const chapters = [INTRODUCTION, ...props.chapters];
  const title = getChapter(props.chapters, currentTime)?.title;
  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!isPaused) return audio.pause();
    if (audio.error) audio.load();
    void audio.play().catch(() => setIsPaused(true));
  };
  useEffect(() => {
    if (hasStarted) playerRef.current?.querySelector("button")?.focus();
  }, [hasStarted]);
  return (
    <div className="mt-4 flex min-h-[41px] flex-col items-start pointer-coarse:min-h-[51px]">
      <audio
        ref={audioRef}
        src={props.src}
        preload="none"
        onPlay={(event) => {
          setIsPaused(false);
          setHasStarted(true);
          setIsWaiting(event.currentTarget.readyState < HTMLMediaElement.HAVE_FUTURE_DATA);
        }}
        onPause={() => setIsPaused(true)}
        onWaiting={() => setIsWaiting(true)}
        onPlaying={() => setIsWaiting(false)}
        onLoadStart={() => setHasFailed(false)}
        onError={() => {
          setHasFailed(true);
          setIsPaused(true);
        }}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onEnded={() => setCurrentTime(props.duration)}
      />
      {hasStarted ? (
        <div
          ref={playerRef}
          role="group"
          aria-label="Listen"
          className="flex w-full flex-col gap-2.5 transition-opacity duration-150 ease-out motion-reduce:transition-none starting:opacity-0"
        >
          <div className="flex items-center gap-1.5 pointer-coarse:gap-3">
            <MediaPlayChip isPaused={isPaused} isWaiting={isWaiting} onToggle={toggle} />
            <MediaMuteChip audioRef={audioRef} />
            <MediaClock
              time={currentTime}
              duration={props.duration}
              failure={hasFailed ? "The recording didn’t load" : undefined}
            />
            <a
              href={`#${title === undefined ? "content" : getSectionId(title)}`}
              className={cn(NAVIGATION_LINK_CLASS_NAME, "ml-1.5 min-w-0 truncate text-xs")}
            >
              {title ?? INTRODUCTION.title}
            </a>
            <div className="ms-auto">
              <MediaSpeedChip audioRef={audioRef} />
            </div>
          </div>
          <MediaSeekBar
            time={currentTime}
            duration={props.duration}
            chapters={chapters}
            onSeek={(seconds) => {
              if (audioRef.current) audioRef.current.currentTime = seconds;
              setCurrentTime(seconds);
            }}
          />
        </div>
      ) : (
        <Button onClick={toggle}>
          <span data-icon="inline-start" className="flex">
            <PlayPauseIcon isPaused />
          </span>
          Listen
          <span className="text-faint tabular-nums">{getClock(props.duration)}</span>
        </Button>
      )}
    </div>
  );
};

const ArticleBody = (props: PartProps) => (
  <div className="mt-8 flex flex-col gap-4 [&>section]:mt-6">{props.children}</div>
);

interface JustifiedProps {
  tag: "p" | "aside" | "li";
  className?: string;
  isItalic?: boolean;
  children: ReactNode;
}

const Justified = (props: JustifiedProps) => {
  const justify = use(justifyContext);
  const className = cn("text-pretty", props.isItalic && "italic", props.className);
  if (justify) {
    return (
      <props.tag
        className={className}
        dangerouslySetInnerHTML={{
          __html: justify(props.children, props.isItalic === true),
        }}
      />
    );
  }
  if (import.meta.env.DEV) return <props.tag className={className}>{props.children}</props.tag>;
  return (
    <props.tag
      className={className}
      dangerouslySetInnerHTML={{ __html: "" }}
      suppressHydrationWarning
    />
  );
};

interface ParagraphProps {
  isItalic?: boolean;
  children: ReactNode;
}

const ArticleParagraph = (props: ParagraphProps) => (
  <Justified tag="p" isItalic={props.isItalic}>
    {props.children}
  </Justified>
);

const ArticleItem = (props: PartProps) => <Justified tag="li">{props.children}</Justified>;

const ArticleAside = (props: PartProps) => (
  <Justified tag="aside" className="border-l-2 pl-4 text-muted-foreground">
    {props.children}
  </Justified>
);

export const Article = {
  Root: ArticleRoot,
  Navigation: ArticleNavigation,
  Back: ArticleBack,
  Contents: ArticleContents,
  ContentsLink: ArticleContentsLink,
  Title: ArticleTitle,
  Byline: ArticleByline,
  Body: ArticleBody,
  Paragraph: ArticleParagraph,
  Item: ArticleItem,
  Listen: ArticleListen,
  Aside: ArticleAside,
};
