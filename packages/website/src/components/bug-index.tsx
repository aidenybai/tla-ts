import { IconChevronSm, IconSearch } from "@pierre/icons";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import { BugName, COUNT_FORMAT, FixLink, ProjectLogo, ProjectStats } from "@/components/found-bugs";
import { useInView } from "@/hooks/use-in-view";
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
  project: string | undefined;
  setProject: (project: string | undefined) => void;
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
  const [project, setProject] = useState<string>();
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = props.bugs.filter((bug) => {
    const text = `${bug.project} ${bug.title} ${bug.summary}`.toLowerCase();
    return (
      (tab === "all" || bug.category === tab) &&
      (project === undefined || bug.project === project) &&
      terms.every((term) => text.includes(term))
    );
  });
  return (
    <bugIndexContext.PartsContext
      value={{ bugs: props.bugs, tab, setTab, query, setQuery, project, setProject, matches }}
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

const CHART_BARS = 8;
const NARROW_CHART_BARS = 5;

const getAxisTicks = (peak: number) => {
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  const step = peak / magnitude > 3 ? magnitude : magnitude / 2;
  return Array.from({ length: Math.ceil(peak / step) + 1 }, (_tick, position) => position * step);
};

const BugIndexChart = () => {
  const index = bugIndexContext.useParts();
  const chartRef = useRef<HTMLElement>(null);
  const isInView = useInView(chartRef, { isOnce: true, amount: 0.5 });
  const projects = [...Map.groupBy(index.bugs, (bug) => bug.project)]
    .map((group) => ({
      project: group[0],
      count: group[1].length,
      downloads: Math.max(...group[1].map((bug) => bug.downloads)),
    }))
    .sort((left, right) => right.downloads - left.downloads)
    .slice(0, CHART_BARS);
  const ticks = getAxisTicks(projects[0].downloads);
  const ceiling = ticks[ticks.length - 1];
  return (
    <figure ref={chartRef} className="flex flex-col gap-4 text-xs tabular-nums">
      <figcaption className="text-sm text-faint">
        Weekly npm downloads of the most used packages with a bug
      </figcaption>
      <div className="grid grid-cols-[auto_1fr] gap-x-3">
        <div className="flex h-48 flex-col-reverse justify-between text-right text-faint">
          {ticks.map((tick) => (
            <span key={tick} className="h-0 leading-0">
              {COUNT_FORMAT.format(tick)}
            </span>
          ))}
        </div>
        <div className="relative h-48">
          <div className="absolute inset-0 flex flex-col justify-between">
            {ticks.map((tick) => (
              <span key={tick} className="border-t border-dashed border-border" />
            ))}
          </div>
          <div className="absolute inset-0 flex items-end gap-3 px-2">
            {projects.map((bar, position) => (
              <button
                key={bar.project}
                type="button"
                aria-label={`${bar.project}, ${bar.count} bugs, ${COUNT_FORMAT.format(bar.downloads)} downloads per week`}
                aria-pressed={index.project === bar.project}
                onClick={() =>
                  index.setProject(index.project === bar.project ? undefined : bar.project)
                }
                className={cn(
                  "group flex h-full flex-1 cursor-pointer items-end outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint",
                  position >= NARROW_CHART_BARS && "max-sm:hidden",
                )}
              >
                <span
                  style={{
                    height: `${(bar.downloads / ceiling) * 100}%`,
                    scale: `1 ${isInView ? 1 : 0}`,
                    transitionDelay: `${position * 40}ms`,
                  }}
                  className={cn(
                    "w-full origin-bottom rounded-t-sm bg-linear-to-b from-syntax-number to-syntax-number/10 transition-[scale,opacity] duration-700 ease-(--ease-out) group-hover:opacity-80 motion-reduce:transition-none forced-colors:bg-[CanvasText]",
                    index.project !== undefined && index.project !== bar.project && "opacity-30",
                  )}
                />
              </button>
            ))}
          </div>
        </div>
        <div className="col-start-2 mt-2 flex gap-3 px-2 text-center leading-tight text-faint">
          {projects.map((bar, position) => (
            <span
              key={bar.project}
              className={cn(
                "min-w-0 flex-1 wrap-anywhere",
                position >= NARROW_CHART_BARS && "max-sm:hidden",
              )}
            >
              {bar.project}
            </span>
          ))}
        </div>
      </div>
    </figure>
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
                  <ProjectStats bug={row.bug} className="max-sm:hidden" />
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
                  {row.isNamed && <ProjectStats bug={row.bug} className="max-sm:hidden" />}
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
  Chart: BugIndexChart,
  Tabs: BugIndexTabs,
  Search: BugIndexSearch,
  List: BugIndexList,
};
