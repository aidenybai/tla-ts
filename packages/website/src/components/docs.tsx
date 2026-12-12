import { IconChevronSm } from "@pierre/icons";
import { cn } from "cn";
import { chapters } from "virtual:docs";
import { DOCS_GROUPS, getDocsRoute } from "@/lib/docs";
import { Reader } from "./reader";

interface PagesProps {
  slug: string;
}

const DocsPages = (props: PagesProps) =>
  DOCS_GROUPS.map((group, index) => (
    <Reader.List key={group.title} title={`${index + 1}. ${group.title}`}>
      {group.slugs.map((slug) => (
        <Reader.Link
          key={slug}
          href={getDocsRoute(slug)}
          current={slug === props.slug ? "page" : undefined}
        >
          {chapters[slug].title}
        </Reader.Link>
      ))}
    </Reader.List>
  ));

interface TurnProps {
  previous: string | undefined;
  next: string | undefined;
}

const DocsArrows = (props: TurnProps) => (
  <nav aria-label="Turn page" className="-ml-2 flex">
    {[props.previous, props.next].map((slug, index) => (
      <a
        key={slug ?? "end"}
        href={slug && getDocsRoute(slug)}
        aria-label={slug && `${index === 0 ? "Previous" : "Next"}: ${chapters[slug].title}`}
        aria-hidden={!slug}
        className={cn(
          "grid h-10 w-6 place-items-center pointer-coarse:w-10",
          slug ? "hover:text-primary" : "text-border",
        )}
      >
        <IconChevronSm className={cn("size-3", index === 0 ? "rotate-90" : "-rotate-90")} />
      </a>
    ))}
  </nav>
);

const DocsTurn = (props: TurnProps) => (
  <nav
    aria-label="Previous and next page"
    className="mt-20 flex justify-between gap-6 border-t border-dotted border-input pt-6 text-sm"
  >
    {props.previous && (
      <a
        href={getDocsRoute(props.previous)}
        className="flex flex-col gap-1 py-1 hover:text-primary"
      >
        <span className="font-pixel text-[11px] text-faint uppercase">Previous</span>
        {chapters[props.previous].title}
      </a>
    )}
    {props.next && (
      <a
        href={getDocsRoute(props.next)}
        className="ml-auto flex flex-col gap-1 py-1 text-right hover:text-primary"
      >
        <span className="font-pixel text-[11px] text-faint uppercase">Next</span>
        {chapters[props.next].title}
      </a>
    )}
  </nav>
);

export const Docs = {
  Pages: DocsPages,
  Arrows: DocsArrows,
  Turn: DocsTurn,
};
