import { IconChevronSm } from "@pierre/icons";
import { useId, useState, type ReactNode } from "react";
import { cn } from "cn";
import { BOOK_GROUPS, BOOK_SLUGS, getBookRoute } from "@/lib/book";

const LINK_CLASS_NAME =
  "rounded-xs text-sm text-faint transition-colors duration-150 ease-out hover:text-prose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint";

interface PartProps {
  children: ReactNode;
}

const BookRoot = (props: PartProps) => (
  <main className="mx-auto max-w-[644px] px-6 py-16 text-prose sm:py-28">{props.children}</main>
);

interface PagesProps {
  slug: string;
  titles: Record<string, string>;
}

const BookPages = (props: PagesProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const navigationId = useId();
  return (
    <aside className="flex flex-col gap-6 max-lg:mb-8 lg:fixed lg:top-28 lg:left-[calc(50%-538px)] lg:w-48">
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
        id={navigationId}
        aria-label="Book pages"
        className={cn(
          "flex flex-col gap-5 lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-2",
          !isOpen && "max-lg:hidden",
        )}
      >
        {BOOK_GROUPS.map((group) => (
          <section key={group.title} className="flex flex-col">
            <h2 className="pb-1 text-sm text-foreground">{group.title}</h2>
            <ul className="flex flex-col">
              {group.slugs.map((slug) => (
                <li key={slug}>
                  <a
                    href={getBookRoute(slug)}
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
      </nav>
    </aside>
  );
};

const BookTitle = (props: PartProps) => (
  <h1 className="font-pixel text-[22px]/8 text-foreground">{props.children}</h1>
);

const BookSummary = (props: PartProps) => (
  <div className="mt-2 text-muted-foreground">{props.children}</div>
);

const BookBody = (props: PartProps) => (
  <div className="mt-8 flex flex-col gap-4 [&>section]:mt-6">{props.children}</div>
);

interface TurnProps {
  slug: string;
  titles: Record<string, string>;
}

const BookTurn = (props: TurnProps) => {
  const index = BOOK_SLUGS.indexOf(props.slug);
  const previous = BOOK_SLUGS[index - 1];
  const next = BOOK_SLUGS[index + 1];
  return (
    <nav aria-label="Previous and next page" className="mt-16 flex justify-between gap-6 text-sm">
      {previous === undefined ? (
        <span />
      ) : (
        <a
          href={getBookRoute(previous)}
          className={cn(LINK_CLASS_NAME, "flex flex-col gap-1 py-1")}
        >
          <span>Previous</span>
          <span className="text-foreground">{props.titles[previous]}</span>
        </a>
      )}
      {next !== undefined && (
        <a
          href={getBookRoute(next)}
          className={cn(LINK_CLASS_NAME, "flex flex-col items-end gap-1 py-1 text-right")}
        >
          <span>Next</span>
          <span className="text-foreground">{props.titles[next]}</span>
        </a>
      )}
    </nav>
  );
};

export const Book = {
  Root: BookRoot,
  Pages: BookPages,
  Title: BookTitle,
  Summary: BookSummary,
  Body: BookBody,
  Turn: BookTurn,
};
