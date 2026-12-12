import { IconChevronSm } from "@pierre/icons";
import { cn } from "cn";
import { type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { Footer } from "./footer";
import { HomeLink } from "./logo";
import { PlaygroundLink } from "./project-links";
import { ThemeOptions } from "./theme-options";
import { DropdownMenu } from "./ui/dropdown-menu";

interface PartProps {
  children: ReactNode;
}

const getScrollDistance = () => document.documentElement.scrollHeight - window.innerHeight;

const subscribeToScroll = (update: () => void) => {
  const observer = new ResizeObserver(update);
  observer.observe(document.body);
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  return () => {
    observer.disconnect();
    window.removeEventListener("scroll", update);
    window.removeEventListener("resize", update);
  };
};

const ReaderRuler = () => {
  const isHydrated = useIsHydrated();
  const progress = useSyncExternalStore(
    subscribeToScroll,
    () => {
      const distance = getScrollDistance();
      return distance > 0 ? Math.min(1, Math.max(0, window.scrollY / distance)) : 0;
    },
    () => 0,
  );
  if (!isHydrated) return null;
  return (
    <div className="fixed top-20 right-4 bottom-12 w-14 text-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-4 max-lg:hidden">
      <div
        aria-hidden
        className="absolute inset-y-0 right-0 w-3 bg-[repeating-linear-gradient(to_bottom,currentColor_0_1px,transparent_1px_100px)] text-foreground"
      />
      <div
        aria-hidden
        className="absolute inset-y-0 right-0 w-2 bg-[repeating-linear-gradient(to_bottom,currentColor_0_1px,transparent_1px_10px)] text-input/60"
      />
      <div
        aria-hidden
        style={{ top: `${progress * 100}%` }}
        className="absolute right-0 flex -translate-y-1/2 items-center gap-2 font-pixel text-xs"
      >
        {progress.toFixed(2)}
        <span className="h-px w-4 bg-primary" />
      </div>
      <input
        type="range"
        min={0}
        max={100}
        step="any"
        value={progress * 100}
        aria-label="Reading progress"
        aria-valuetext={`${Math.round(progress * 100)}%`}
        onChange={(event) =>
          window.scrollTo(0, (event.currentTarget.valueAsNumber * getScrollDistance()) / 100)
        }
        className="absolute inset-0 size-full cursor-ns-resize opacity-0 [writing-mode:vertical-lr]"
      />
    </div>
  );
};

const ReaderRoot = (props: PartProps) => (
  <>
    <div className="mx-auto max-w-[53rem] sm:w-[calc(100%-5rem)] lg:ml-[max(15.5rem,calc(50%-26.5rem))] lg:w-[calc(100%-21rem)] lg:pt-20">
      {props.children}
      <ReaderRuler />
    </div>
    <Footer />
  </>
);

interface SidebarProps extends PartProps {
  label: "Pages" | "Contents";
}

const ReaderSidebar = (props: SidebarProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const navigationId = useId();
  const navigation = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    navigation.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [isOpen]);
  return (
    <aside className="flex flex-col gap-5 max-sm:px-4 max-lg:pt-4 lg:fixed lg:inset-y-0 lg:left-8 lg:w-48 lg:pt-10 lg:pb-8">
      <div className="flex items-center justify-between lg:mb-3">
        <HomeLink />
        <button
          type="button"
          ref={trigger}
          aria-expanded={isOpen}
          aria-controls={navigationId}
          onClick={() => setIsOpen(!isOpen)}
          className="flex min-h-11 cursor-pointer items-center gap-2 font-pixel text-xs uppercase hover:text-primary lg:hidden"
        >
          {props.label}
          <IconChevronSm className={cn("size-3.5", isOpen && "rotate-180")} />
        </button>
      </div>
      <nav
        ref={navigation}
        id={navigationId}
        aria-label={props.label === "Pages" ? "Docs pages" : "Table of contents"}
        onClickCapture={(event) => {
          if (event.target instanceof HTMLAnchorElement) setIsOpen(false);
        }}
        onKeyDown={(event) => {
          if (isOpen && event.key === "Escape") {
            setIsOpen(false);
            trigger.current?.focus();
          }
        }}
        className={cn(
          "flex min-h-0 flex-col gap-6 overflow-y-auto overscroll-contain pr-2 text-[13px]/4 max-lg:max-h-[60dvh] lg:scroll-py-8 lg:pb-8 lg:mask-[linear-gradient(black_calc(100%-2rem),transparent)]",
          !isOpen && "max-lg:hidden",
        )}
      >
        {props.children}
      </nav>
      <div className="mt-auto max-lg:hidden">
        <PlaygroundLink />
      </div>
    </aside>
  );
};

interface ListProps extends PartProps {
  title: string;
}

const ReaderList = (props: ListProps) => (
  <section>
    <h2 className="mb-3 font-pixel text-xs uppercase">{props.title}</h2>
    <ul className="list-disc pl-7 marker:text-[10px]">{props.children}</ul>
  </section>
);

interface LinkProps extends PartProps {
  href: string;
  current?: "page" | "location";
}

const ReaderLink = (props: LinkProps) => (
  <li className="has-aria-[current]:text-primary hover:text-primary">
    <a
      href={props.href}
      aria-current={props.current}
      className="block py-1 text-pretty hover:underline forced-colors:aria-[current]:underline pointer-coarse:py-3"
    >
      {props.children}
    </a>
  </li>
);

interface ToolbarProps {
  group: string;
  title: string;
  children?: ReactNode;
}

const ReaderToolbar = (props: ToolbarProps) => (
  <div className="flex h-11 items-center gap-3 font-pixel text-[11px] uppercase max-sm:pl-4">
    {props.children}
    <div className="truncate">
      <span className="text-faint">{props.group} / </span>
      {props.title}
    </div>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label="Reading settings"
        className="ml-auto grid size-10 shrink-0 cursor-pointer place-items-center hover:text-primary"
      >
        <svg
          aria-hidden
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="var(--background)"
          stroke="currentColor"
        >
          <path d="M1 5H15M1 11H15" />
          <path d="M5 2.5 7.5 5 5 7.5 2.5 5ZM11 8.5 13.5 11 11 13.5 8.5 11Z" />
        </svg>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <ThemeOptions />
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
);

const ReaderSheet = (props: PartProps) => (
  <main
    id="content"
    className="border-y bg-card px-4 py-14 text-prose shadow-[0_1px_12px_rgb(0_0_0/0.04)] sm:border-x sm:px-10 sm:py-28"
  >
    <div className="mx-auto max-w-[596px]">{props.children}</div>
  </main>
);

const ReaderHeading = (props: PartProps) => (
  <header className="mb-12 flex flex-col items-center gap-3 text-center text-sm/[1.5] text-balance after:mt-5 after:w-6 after:border-t after:border-dashed after:border-current sm:mb-20">
    {props.children}
  </header>
);

const ReaderMetadata = (props: PartProps) => (
  <p className="mb-3 flex flex-wrap items-baseline justify-center gap-x-2 font-pixel text-[10px]/5 uppercase [&>span]:text-input">
    {props.children}
  </p>
);

const ReaderTitle = (props: PartProps) => (
  <h1 className="text-[2rem]/[1.1] tracking-[-0.025em] sm:text-4xl/[1.1]">{props.children}</h1>
);

const ReaderBody = (props: PartProps) => (
  <div className="flex flex-col gap-5 leading-[1.7] [&>section]:mt-8 [&>section]:gap-5 [&>section:first-child]:mt-0">
    {props.children}
  </div>
);

export const Reader = Object.assign(ReaderRoot, {
  Sidebar: ReaderSidebar,
  List: ReaderList,
  Link: ReaderLink,
  Toolbar: ReaderToolbar,
  Sheet: ReaderSheet,
  Heading: ReaderHeading,
  Metadata: ReaderMetadata,
  Title: ReaderTitle,
  Body: ReaderBody,
});
