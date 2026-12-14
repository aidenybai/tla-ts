import { IconSearch } from "@pierre/icons";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import { BugName, FixLink } from "@/components/found-bugs";
import { ToggleGroup } from "@/components/ui/toggle-group";
import type { BugCategory, BugListing } from "@/lib/site-data";
import { createPartsContext } from "@/lib/utils";

type BugTab = "all" | BugCategory;

const BUG_TABS: { value: BugTab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "correctness", label: "Correctness" },
  { value: "security", label: "Security" },
  { value: "performance", label: "Performance" },
];

interface BugIndexState {
  bugs: BugListing[];
  tab: BugTab;
  setTab: (tab: BugTab) => void;
  query: string;
  setQuery: (query: string) => void;
  matches: BugListing[];
}

const bugIndexContext = createPartsContext<BugIndexState>("BugIndex.Root");

interface BugIndexRootProps {
  bugs: BugListing[];
  children: ReactNode;
}

const BugIndexRoot = (props: BugIndexRootProps) => {
  const [tab, setTab] = useState<BugTab>("all");
  const [query, setQuery] = useState("");
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = props.bugs.filter((bug) => {
    const text = `${bug.project} ${bug.title} ${bug.summary}`.toLowerCase();
    return (tab === "all" || bug.category === tab) && terms.every((term) => text.includes(term));
  });
  return (
    <bugIndexContext.PartsContext
      value={{ bugs: props.bugs, tab, setTab, query, setQuery, matches }}
    >
      {props.children}
    </bugIndexContext.PartsContext>
  );
};

const BugIndexTabs = () => {
  const index = bugIndexContext.useParts();
  return (
    <ToggleGroup.Root
      label="Bug category"
      variant="pill"
      className="max-sm:w-full max-sm:[&>button]:flex-1 max-sm:[&>button]:px-1"
      value={index.tab}
      onValueChange={(value) =>
        index.setTab(BUG_TABS.find((tab) => tab.value === value)?.value ?? "all")
      }
    >
      {BUG_TABS.map((tab) => (
        <ToggleGroup.Item key={tab.value} value={tab.value}>
          {tab.label}
          <span className="ml-1 text-faint tabular-nums max-sm:hidden">
            {tab.value === "all"
              ? index.bugs.length
              : index.bugs.filter((bug) => bug.category === tab.value).length}
          </span>
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
};

const BugIndexSearch = () => {
  const index = bugIndexContext.useParts();
  return (
    <label className="relative flex items-center">
      <IconSearch className="pointer-events-none absolute left-3 size-4 text-faint" />
      <input
        type="search"
        aria-label="Search bugs"
        placeholder="Search bugs"
        value={index.query}
        onChange={(event) => index.setQuery(event.target.value)}
        className="h-9 w-full rounded-lg border bg-card pr-3 pl-9 text-sm text-foreground outline-none placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint max-sm:text-base pointer-coarse:h-11 [&::-webkit-search-cancel-button]:appearance-none"
      />
    </label>
  );
};

const ROW_HEIGHT_PX = 40;
const LIST_BORDER_PX = 2;
const PRERENDERED_ROWS = 30;

const BugIndexList = () => {
  const index = bugIndexContext.useParts();
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const virtualizer = useWindowVirtualizer({
    count: index.matches.length,
    estimateSize: () => ROW_HEIGHT_PX,
    getItemKey: (position) => index.matches[position].slug,
    overscan: 12,
    scrollMargin,
  });
  const virtualRows = virtualizer.getVirtualItems();
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list !== null)
      setScrollMargin(Math.round(list.getBoundingClientRect().top + window.scrollY));
  });
  if (index.matches.length === 0)
    return (
      <p role="status" className="rounded-[0.875rem] border px-4 py-2.5 text-sm wrap-anywhere">
        {index.query.trim() === "" ? "No bugs here yet." : `No bugs match “${index.query.trim()}”.`}
      </p>
    );
  const rows =
    virtualRows.length > 0
      ? virtualRows.map((row) => row.index)
      : index.matches.slice(0, PRERENDERED_ROWS).map((_bug, position) => position);
  return (
    <div
      ref={listRef}
      className="relative overflow-hidden rounded-[0.875rem] border text-sm"
      style={{ height: virtualizer.getTotalSize() + LIST_BORDER_PX }}
    >
      <ul
        className="absolute inset-x-0 top-0"
        style={{
          transform: `translateY(${(virtualRows[0]?.start ?? scrollMargin) - scrollMargin}px)`,
        }}
      >
        {rows.map((position) => {
          const bug = index.matches[position];
          return (
            <li
              key={bug.slug}
              ref={virtualizer.measureElement}
              data-index={position}
              className={cn(
                "relative flex items-center gap-x-3 gap-y-0.5 px-4 hover:bg-muted/50 max-sm:flex-wrap max-sm:py-2.5 sm:h-10 sm:pointer-coarse:h-11",
                position < index.matches.length - 1 && "border-b",
              )}
            >
              <div
                className={cn(
                  "min-w-0 max-sm:flex-1 sm:w-44 sm:shrink-0",
                  index.matches[position - 1]?.project === bug.project &&
                    "sm:[&_a]:text-transparent sm:[&_svg]:invisible",
                )}
              >
                <BugName bug={bug} />
              </div>
              <span className="min-w-0 max-sm:order-last max-sm:basis-full sm:flex-1 sm:truncate">
                {bug.title}
              </span>
              <FixLink bug={bug} />
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export const BugIndex = {
  Root: BugIndexRoot,
  Tabs: BugIndexTabs,
  Search: BugIndexSearch,
  List: BugIndexList,
};
