import { IconChevronSm, IconSearch } from "@pierre/icons";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import { BugMap } from "@/components/bug-map";
import { BugName, FixLink, ProjectLogo, ProjectStats } from "@/components/found-bugs";
import { ToggleGroup } from "@/components/ui/toggle-group";
import type { BugCategory, BugListing } from "@/lib/site-data";
import { createPartsContext } from "@/lib/utils";
import { TitleText } from "@/components/ui/title-text";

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
      className="grid grid-cols-[4.75rem_7.5rem_4.75rem_7rem] @min-[35rem]:mt-0.5 @min-[35rem]:pointer-coarse:mt-1.5 @max-[35rem]:w-full @max-[35rem]:grid-cols-[0.68fr_1.15fr_0.87fr_1.3fr] @max-[35rem]:[&>button]:px-0 @max-[17rem]:grid-cols-2 @max-[11rem]:grid-cols-1 @max-[17rem]:rounded-xl @max-[17rem]:gap-y-2 @max-[17rem]:[&>button]:h-auto @max-[17rem]:[&>button]:min-h-[44px] @max-[17rem]:[&>button]:wrap-anywhere"
      value={index.tab}
      onValueChange={(value) =>
        index.setTab(BUG_TABS.find((tab) => tab.value === value)?.value ?? "all")
      }
    >
      {BUG_TABS.map((tab) => (
        <ToggleGroup.Item key={tab.value} value={tab.value}>
          {tab.label}
          <span className="ml-1 text-faint tabular-nums @max-[35rem]:hidden">
            {(tab.value === "all"
              ? index.bugs.length
              : index.bugs.filter((bug) => bug.category === tab.value).length
            ).toLocaleString("en-US")}
          </span>
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
};

const BugIndexSearch = () => {
  const index = bugIndexContext.useParts();
  const input = useRef<HTMLInputElement>(null);
  const setQuery = index.setQuery;
  useLayoutEffect(() => {
    if (input.current) setQuery(input.current.value);
  }, [setQuery]);
  return (
    <label className="relative flex min-w-0 flex-1 items-center @max-[35rem]:basis-full">
      <IconSearch className="pointer-events-none absolute left-3 size-4 text-faint @max-[8rem]:hidden" />
      <input
        ref={input}
        type="search"
        aria-label="Search bugs"
        placeholder="Search bugs"
        value={index.query}
        onChange={(event) => index.setQuery(event.target.value)}
        className="h-9 min-w-0 w-full rounded-lg border bg-card pr-3 pl-9 text-sm text-foreground @max-[8rem]:px-1 outline-none placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint @max-[35rem]:text-base pointer-coarse:h-11 [&::-webkit-search-cancel-button]:appearance-none"
      />
    </label>
  );
};

const BugIndexMap = () => {
  const index = bugIndexContext.useParts();
  const [isRotating, setIsRotating] = useState(true);
  return (
    <figure className="@container relative flex h-[max(364px,16rem)] flex-col overflow-hidden rounded-[18px] bg-card font-sans text-sm shadow-raised sm:h-[max(408px,16rem)]">
      {index.matches.length ? (
        <BugMap
          key={`${index.tab}:${index.query}`}
          matches={index.matches}
          isRotating={isRotating}
          setIsRotating={setIsRotating}
        />
      ) : (
        <p role="status" className="m-auto max-h-full overflow-auto p-4 text-center wrap-anywhere">
          {index.query.trim() === ""
            ? "No bugs here yet."
            : `No bugs match “${index.query.trim()}”.`}
        </p>
      )}
    </figure>
  );
};

const ROW_HEIGHT_PX = 40;
const LIST_BORDER_PX = 2;
const PRERENDERED_ROWS = 30;
const ROW_CLASS_NAME =
  "relative flex items-center gap-x-3 gap-y-0.5 px-4 wrap-anywhere hover:bg-muted/50 @max-[35rem]:flex-wrap @max-[35rem]:py-2.5 pointer-coarse:min-h-11 @min-[35rem]:h-10 @min-[35rem]:pointer-coarse:h-11";
const TOGGLE_CLASS_NAME =
  "flex w-full cursor-pointer flex-wrap items-center gap-x-3 text-left outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-faint";

type IndexRow =
  | { kind: "bug"; key: string; bug: BugListing; isNamed: boolean }
  | { kind: "project"; key: string; bug: BugListing; count: number; isOpen: boolean };

const getIndexRows = (
  bugs: BugListing[],
  isSearching: boolean,
  openKeys: Set<string>,
): IndexRow[] => {
  if (isSearching)
    return bugs.map((bug, position) => ({
      kind: "bug",
      key: bug.slug,
      bug,
      isNamed: bugs[position - 1]?.project !== bug.project,
    }));
  const rows: IndexRow[] = [];
  for (const [project, projectBugs] of Map.groupBy(bugs, (bug) => bug.project)) {
    if (projectBugs.length === 1) {
      rows.push({ kind: "bug", key: projectBugs[0].slug, bug: projectBugs[0], isNamed: true });
      continue;
    }
    const projectKey = `project:${project}`;
    const isProjectOpen = openKeys.has(projectKey);
    rows.push({
      kind: "project",
      key: projectKey,
      bug: projectBugs[0],
      count: projectBugs.length,
      isOpen: isProjectOpen,
    });
    if (!isProjectOpen) continue;
    for (const bug of projectBugs) rows.push({ kind: "bug", key: bug.slug, bug, isNamed: false });
  }
  return rows;
};

const STATS_CLASS_NAME = "w-32 gap-0 @max-[35rem]:hidden [&>span]:w-16";

interface ChevronProps {
  isOpen: boolean;
}

const Chevron = (props: ChevronProps) => (
  <IconChevronSm className={cn("size-3.5 shrink-0 text-faint", !props.isOpen && "-rotate-90")} />
);

const BugIndexList = () => {
  const index = bugIndexContext.useParts();
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [openKeys, setOpenKeys] = useState(new Set<string>());
  const indexRows = getIndexRows(index.matches, index.query.trim() !== "", openKeys);
  const virtualizer = useWindowVirtualizer({
    count: indexRows.length,
    estimateSize: () => ROW_HEIGHT_PX,
    getItemKey: (position) => indexRows[position].key,
    overscan: 12,
    scrollMargin,
  });
  const virtualRows = virtualizer.getVirtualItems();
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list !== null)
      setScrollMargin(Math.round(list.getBoundingClientRect().top + window.scrollY));
  });
  if (index.matches.length === 0) return null;
  const toggle = (key: string) =>
    setOpenKeys(
      openKeys.has(key) ? openKeys.difference(new Set([key])) : new Set(openKeys).add(key),
    );
  const positions =
    virtualRows.length > 0
      ? virtualRows.map((row) => row.index)
      : indexRows.slice(0, PRERENDERED_ROWS).map((_row, position) => position);
  return (
    <div
      ref={listRef}
      className="@container relative overflow-hidden rounded-[0.875rem] border font-sans text-sm"
      style={{ height: virtualizer.getTotalSize() + LIST_BORDER_PX }}
    >
      <ul
        className="absolute inset-x-0 top-0"
        style={{
          transform: `translateY(${(virtualRows[0]?.start ?? scrollMargin) - scrollMargin}px)`,
        }}
      >
        {positions.map((position) => {
          const row = indexRows[position];
          return (
            <li
              key={row.key}
              ref={virtualizer.measureElement}
              data-index={position}
              data-kind={row.kind}
              className={cn(ROW_CLASS_NAME, position < indexRows.length - 1 && "border-b")}
            >
              {row.kind === "project" && (
                <button
                  type="button"
                  aria-expanded={row.isOpen}
                  onClick={() => toggle(row.key)}
                  className={TOGGLE_CLASS_NAME}
                >
                  <span className="flex min-w-0 items-center gap-2 text-foreground @max-[35rem]:flex-1 @min-[35rem]:w-44 @min-[35rem]:shrink-0">
                    <ProjectLogo bug={row.bug} className="h-3.5 w-5" />
                    <span className="truncate font-medium">{row.bug.project}</span>
                  </span>
                  <span className="shrink-0 text-faint tabular-nums @min-[35rem]:flex-1">
                    {row.count.toLocaleString("en-US")} bugs
                  </span>
                  <ProjectStats bug={row.bug} className={STATS_CLASS_NAME} />
                  <Chevron isOpen={row.isOpen} />
                </button>
              )}
              {row.kind === "bug" && (
                <>
                  <div
                    className={cn(
                      "min-w-0 @max-[35rem]:flex-1 @min-[35rem]:w-44 @min-[35rem]:shrink-0",
                      !row.isNamed &&
                        "@min-[35rem]:[&_a]:text-transparent @min-[35rem]:[&_svg]:invisible",
                    )}
                  >
                    <BugName bug={row.bug} />
                  </div>
                  <span className="min-w-0 @max-[35rem]:order-last @max-[35rem]:basis-full @min-[35rem]:flex-1 @min-[35rem]:truncate">
                    <TitleText text={row.bug.title} />
                  </span>
                  {row.isNamed && <ProjectStats bug={row.bug} className={STATS_CLASS_NAME} />}
                  <span className="shrink-0 @min-[35rem]:hidden">
                    <FixLink bug={row.bug} />
                  </span>
                  <span className="w-3.5 shrink-0 @max-[35rem]:hidden" />
                </>
              )}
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
  Map: BugIndexMap,
  List: BugIndexList,
};
