import { IconChevronSm, IconSearch } from "@pierre/icons";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import { BugName, FixLink, ProjectLogo } from "@/components/found-bugs";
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
const ROW_CLASS_NAME =
  "relative flex items-center gap-x-3 gap-y-0.5 px-4 hover:bg-muted/50 max-sm:flex-wrap max-sm:py-2.5 sm:h-10 sm:pointer-coarse:h-11";
const TOGGLE_CLASS_NAME =
  "flex w-full cursor-pointer items-center gap-x-3 text-left outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-faint";

type IndexRow =
  | { kind: "bug"; key: string; bug: BugListing; isNamed: boolean }
  | { kind: "project"; key: string; bug: BugListing; count: number; isOpen: boolean }
  | { kind: "family"; key: string; bug: BugListing; count: number; isOpen: boolean };

const groupBugs = (bugs: BugListing[], getKey: (bug: BugListing) => string) => {
  const groups = new Map<string, BugListing[]>();
  for (const bug of bugs) {
    const group = groups.get(getKey(bug));
    if (group) group.push(bug);
    else groups.set(getKey(bug), [bug]);
  }
  return groups;
};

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
  for (const [project, projectBugs] of groupBugs(bugs, (bug) => bug.project)) {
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
    for (const [family, familyBugs] of groupBugs(projectBugs, (bug) => bug.family)) {
      const familyKey = `family:${project}:${family}`;
      const isFamilyOpen = familyBugs.length === 1 || openKeys.has(familyKey);
      if (familyBugs.length > 1)
        rows.push({
          kind: "family",
          key: familyKey,
          bug: familyBugs[0],
          count: familyBugs.length,
          isOpen: isFamilyOpen,
        });
      if (isFamilyOpen)
        for (const bug of familyBugs)
          rows.push({ kind: "bug", key: bug.slug, bug, isNamed: false });
    }
  }
  return rows;
};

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
  if (index.matches.length === 0)
    return (
      <p role="status" className="rounded-[0.875rem] border px-4 py-2.5 text-sm wrap-anywhere">
        {index.query.trim() === "" ? "No bugs here yet." : `No bugs match “${index.query.trim()}”.`}
      </p>
    );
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
      className="relative overflow-hidden rounded-[0.875rem] border text-sm"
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
                  <span className="flex min-w-0 items-center gap-2 text-foreground max-sm:flex-1 sm:w-44 sm:shrink-0">
                    <ProjectLogo bug={row.bug} className="h-3.5 w-5" />
                    <span className="truncate font-medium">{row.bug.project}</span>
                  </span>
                  <span className="min-w-0 text-faint tabular-nums sm:flex-1">
                    {row.count.toLocaleString("en-US")} bugs
                  </span>
                  <Chevron isOpen={row.isOpen} />
                </button>
              )}
              {row.kind === "family" && (
                <button
                  type="button"
                  aria-expanded={row.isOpen}
                  onClick={() => toggle(row.key)}
                  className={TOGGLE_CLASS_NAME}
                >
                  <span className="max-sm:hidden sm:w-44 sm:shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{row.bug.title}</span>
                  <span className="shrink-0 text-faint tabular-nums">
                    +{(row.count - 1).toLocaleString("en-US")} similar
                  </span>
                  <Chevron isOpen={row.isOpen} />
                </button>
              )}
              {row.kind === "bug" && (
                <>
                  <div
                    className={cn(
                      "min-w-0 max-sm:flex-1 sm:w-44 sm:shrink-0",
                      !row.isNamed && "sm:[&_a]:text-transparent sm:[&_svg]:invisible",
                    )}
                  >
                    <BugName bug={row.bug} />
                  </div>
                  <span className="min-w-0 max-sm:order-last max-sm:basis-full sm:flex-1 sm:truncate">
                    {row.bug.title}
                  </span>
                  <FixLink bug={row.bug} />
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
  List: BugIndexList,
};
