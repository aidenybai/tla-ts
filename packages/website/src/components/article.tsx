import { type ReactNode, use, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import {
  getClock,
  MediaClock,
  MediaMuteChip,
  MediaPlayChip,
  MediaSeekBar,
  MediaSpeedChip,
} from "@/components/media-controls";
import { PlayPauseIcon } from "@/components/play-pause-icon";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Reader } from "@/components/reader";
import { justifyContext } from "@/lib/justify-context";
import { getSectionId } from "@/lib/section-id";
import { createPartsContext } from "@/lib/utils";

const ACTIVE_OFFSET_PX = 96;

interface PartProps {
  children: ReactNode;
}

interface ContentsState {
  activeId: string | undefined;
}

const contentsContext = createPartsContext<ContentsState>("Article.Contents");

const ArticleContents = (props: PartProps) => {
  const [activeId, setActiveId] = useState<string>();
  const listRef = useRef<HTMLDivElement>(null);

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
    <contentsContext.PartsContext value={{ activeId }}>
      <div ref={listRef}>
        <Reader.List title="In this article">{props.children}</Reader.List>
      </div>
    </contentsContext.PartsContext>
  );
};

interface ContentsLinkProps {
  children: string;
}

const ArticleContentsLink = (props: ContentsLinkProps) => {
  const contents = contentsContext.useParts();
  const sectionId = getSectionId(props.children);
  return (
    <Reader.Link
      href={`#${sectionId}`}
      current={contents.activeId === sectionId ? "location" : undefined}
    >
      {props.children}
    </Reader.Link>
  );
};

interface BylineProps {
  author: string;
  authorHref: string;
  date: string;
  readTime: string;
  children: string;
}

const ArticleByline = (props: BylineProps) => (
  <Reader.Metadata>
    <Link href={props.authorHref}>{props.author}</Link>
    <span aria-hidden>|</span>
    <time dateTime={props.date}>{props.children}</time>
    <span aria-hidden>|</span>
    {props.readTime}
  </Reader.Metadata>
);

interface ListenProps {
  src: string;
  duration: number;
}

const ArticleListen = (props: ListenProps) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const [isPaused, setIsPaused] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [isWaiting, setIsWaiting] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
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
    <div className="mt-3 flex min-h-[41px] w-full flex-col items-center pointer-coarse:min-h-[51px]">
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
            <div className="ms-auto">
              <MediaSpeedChip audioRef={audioRef} />
            </div>
          </div>
          <MediaSeekBar
            time={currentTime}
            duration={props.duration}
            marks={[]}
            isDisabled={false}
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
  Contents: ArticleContents,
  ContentsLink: ArticleContentsLink,
  Byline: ArticleByline,
  Paragraph: ArticleParagraph,
  Item: ArticleItem,
  Listen: ArticleListen,
  Aside: ArticleAside,
};
