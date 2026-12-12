import { IconChevronSm } from "@pierre/icons";
import { cn } from "cn";
import { useState } from "react";
import { chapters } from "virtual:docs";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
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

const DIGITS = [
  "M-12-28H12M16-24V-4M16 4V24M12 28H-12M-16 24V4M-16-4V-24",
  "M16-24V-4M16 4V24",
  "M-12-28H12M16-24V-4M12 0H-12M-16 4V24M-12 28H12",
  "M-12-28H12M16-24V-4M12 0H-12M16 4V24M-12 28H12",
];

const DocsCounter = () => {
  const isHydrated = useIsHydrated();
  const [isGuarded, setIsGuarded] = useState(false);
  const digits = isGuarded ? DIGITS.slice(0, 3) : DIGITS;
  return (
    <figure className="mb-12 font-pixel text-xs text-primary sm:mb-20">
      <svg
        viewBox="0 0 596 196"
        className="dot-grid w-full max-sm:text-[19px]"
        role="img"
        aria-label={
          isGuarded
            ? "The counter reaches 0, 1 and 2. Each value is less than 3."
            : "The counter starts at 0. Three increments take it to 3, where the check fails."
        }
        fill="var(--card)"
        stroke="currentColor"
        strokeLinejoin="round"
      >
        <path d="M0 38H596M0 138H596" strokeDasharray="2 3" opacity=".45" />
        {digits.map((digit, count) => (
          <g key={digit} transform={`translate(${(isGuarded ? 134 : 52) + count * 164} 88)`}>
            {count > 0 && (
              <g>
                <path d="M-114 0H-50M-58-4-50 0-58 4" fill="none" />
                <text
                  x="-82"
                  y="-14"
                  textAnchor="middle"
                  stroke="none"
                  fill="currentColor"
                  className="text-base max-sm:text-[22px]"
                >
                  +1
                </text>
              </g>
            )}
            <path d="M-40-50H36L42-56H-34ZM36-50 42-56V44L36 50Z" />
            <path d="M36-50 42-56V44L36 50Z" fill="currentColor" fillOpacity=".3" />
            <rect x="-40" y="-50" width="76" height="100" />
            <path d="M-35-44h66v88h-66Z" strokeWidth=".75" opacity=".5" />
            <g fill="none" strokeWidth="6" transform="translate(-2 0)">
              <path d={`${DIGITS[0]}M-12 0H12`} opacity=".08" />
              <path d={digit} />
            </g>
            <path d="M-2 51V64" strokeDasharray="2 2" />
            <text x="-2" y="79" textAnchor="middle" stroke="none" fill="currentColor">
              {count < 3 ? "TRUE" : "FALSE"}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 border-t border-dotted border-input pt-2 text-[11px] text-foreground uppercase">
        <label className="flex min-h-10 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            disabled={!isHydrated}
            className="size-4 cursor-pointer accent-primary"
            checked={isGuarded}
            onChange={(event) => setIsGuarded(event.currentTarget.checked)}
          />
          Stop at 2
        </label>
        <span role="status">
          {digits.length} states / count &lt; 3 {isGuarded ? "passes" : "fails"}
        </span>
      </figcaption>
    </figure>
  );
};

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
  Counter: DocsCounter,
  Arrows: DocsArrows,
  Turn: DocsTurn,
};
