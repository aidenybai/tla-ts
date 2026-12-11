import { IconChevronSm } from "@pierre/icons";
import { Slider } from "@base-ui/react/slider";
import { type ReactNode, use, useEffect, useId, useRef, useState } from "react";
import { cn } from "cn";
import { PlayPauseIcon } from "@/components/play-pause-icon";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { ScrollFade } from "@/components/scroll-fade";
import { justifyContext } from "@/lib/justify-context";
import { getSectionId } from "@/lib/section-id";
import { createPartsContext } from "@/lib/utils";

const ACTIVE_OFFSET_PX = 96;

const NAVIGATION_LINK_CLASS_NAME =
  "rounded-xs text-sm text-faint transition-colors duration-150 ease-out hover:text-prose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

interface PartProps {
  children: ReactNode;
}

const ArticleRoot = (props: PartProps) => (
  <main className="mx-auto max-w-[644px] px-6 py-16 text-prose sm:py-28">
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

interface ListenProps {
  src: string;
  duration: number;
}

const ArticleListen = (props: ListenProps) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPaused, setIsPaused] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  return (
    <div className="mt-4 flex items-center gap-3">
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
  const scope = `j${useId().replace(/\W/g, "")}`;
  const className = cn("@container text-pretty", props.isItalic && "italic", props.className);
  if (justify) {
    return (
      <props.tag
        className={className}
        dangerouslySetInnerHTML={{
          __html: justify(props.children, scope, props.isItalic === true),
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
  Home: ArticleHome,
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
