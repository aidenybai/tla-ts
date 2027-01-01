import { IconChevronSm } from "@pierre/icons";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { ScrollFade } from "@/components/scroll-fade";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { DOCS_GROUPS, DOCS_SLUGS, getDocsRoute } from "@/lib/docs";

const LINK_CLASS_NAME =
  "rounded-xs text-sm text-faint transition-colors duration-150 ease-out hover:text-prose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint";

const scrollToCurrentPage = (navigation: HTMLElement) => {
  const link = navigation.querySelector("[aria-current]")?.getBoundingClientRect();
  if (!link) return;
  const frame = navigation.getBoundingClientRect();
  navigation.scrollTop += link.top - frame.top - (frame.height - link.height) / 2;
};

const SCROLL_SCRIPT = `(${scrollToCurrentPage})(document.currentScript.parentElement)`;

interface PartProps {
  children: ReactNode;
}

const DocsRoot = (props: PartProps) => (
  <main className="mx-auto max-w-[644px] px-6 py-16 text-prose sm:py-28 lg:grid lg:max-w-none lg:grid-cols-[minmax(192px,1fr)_minmax(0,596px)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-[48px] lg:[&>footer]:col-start-2 lg:[&>footer]:self-start">
    <ScrollFade />
    {props.children}
  </main>
);

interface PagesProps {
  slug: string;
  titles: Record<string, string>;
}

const DocsPages = (props: PagesProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const navigationId = useId();
  const navigationRef = useRef<HTMLElement>(null);
  const isHydrated = useIsHydrated();
  useLayoutEffect(() => {
    if (isHydrated && navigationRef.current) scrollToCurrentPage(navigationRef.current);
  }, []);
  return (
    <aside className="flex flex-col gap-6 max-lg:mb-8 lg:sticky lg:top-28 lg:row-span-2 lg:-mb-28 lg:w-full lg:max-w-48 lg:self-start lg:justify-self-end">
      <div className="flex items-center justify-between gap-4">
        <a href="/" className={cn(LINK_CLASS_NAME, "-my-3 flex items-center gap-1 py-3")}>
          <IconChevronSm className="size-3.5 shrink-0 rotate-90" />
          Home
        </a>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={navigationId}
          onClick={() => setIsOpen(!isOpen)}
          className={cn(
            LINK_CLASS_NAME,
            "-my-3 flex cursor-pointer items-center gap-1 py-3 lg:hidden",
          )}
        >
          Pages
          <IconChevronSm className={cn("size-3.5 shrink-0", isOpen && "rotate-180")} />
        </button>
      </div>
      <nav
        ref={navigationRef}
        id={navigationId}
        aria-label="Docs pages"
        className={cn(
          "flex flex-col gap-5 lg:max-h-[calc(100dvh-12rem)] lg:scroll-fade-y lg:overflow-y-auto lg:overscroll-contain lg:pr-2",
          !isOpen && "max-lg:hidden",
        )}
      >
        {DOCS_GROUPS.map((group) => (
          <section key={group.title} className="flex flex-col">
            <h2 className="pb-1 text-sm text-foreground">{group.title}</h2>
            <ul className="flex flex-col">
              {group.slugs.map((slug) => (
                <li key={slug}>
                  <a
                    href={getDocsRoute(slug)}
                    aria-current={slug === props.slug ? "page" : undefined}
                    className={cn(
                      LINK_CLASS_NAME,
                      "flex min-h-7 items-center py-1 text-balance aria-[current]:text-foreground forced-colors:aria-[current]:underline pointer-coarse:min-h-11",
                    )}
                  >
                    {props.titles[slug]}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {!isHydrated && <script dangerouslySetInnerHTML={{ __html: SCROLL_SCRIPT }} />}
      </nav>
    </aside>
  );
};

const DocsTitle = (props: PartProps) => (
  <h1 className="font-serif text-[22px]/8 text-foreground">{props.children}</h1>
);

const DocsSummary = (props: PartProps) => (
  <div className="mt-2 text-muted-foreground">{props.children}</div>
);

const DocsBody = (props: PartProps) => (
  <div className="mt-8 flex flex-col gap-4 [&>section]:mt-6">{props.children}</div>
);

interface TurnProps {
  slug: string;
  titles: Record<string, string>;
}

const DocsTurn = (props: TurnProps) => {
  const index = DOCS_SLUGS.indexOf(props.slug);
  const previous = DOCS_SLUGS[index - 1];
  const next = DOCS_SLUGS[index + 1];
  return (
    <nav aria-label="Previous and next page" className="mt-16 flex justify-between gap-6 text-sm">
      {previous === undefined ? (
        <span />
      ) : (
        <a
          href={getDocsRoute(previous)}
          className={cn(LINK_CLASS_NAME, "flex flex-col gap-1 py-1")}
        >
          <span>Previous</span>
          <span className="text-foreground">{props.titles[previous]}</span>
        </a>
      )}
      {next !== undefined && (
        <a
          href={getDocsRoute(next)}
          className={cn(LINK_CLASS_NAME, "flex flex-col items-end gap-1 py-1 text-right")}
        >
          <span>Next</span>
          <span className="text-foreground">{props.titles[next]}</span>
        </a>
      )}
    </nav>
  );
};

export const Docs = {
  Root: DocsRoot,
  Pages: DocsPages,
  Title: DocsTitle,
  Summary: DocsSummary,
  Body: DocsBody,
  Turn: DocsTurn,
};
