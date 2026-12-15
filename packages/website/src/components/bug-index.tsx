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

interface TreemapCell {
  project: string;
  count: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

const getTreemap = (bugs: BugListing[], width: number, height: number): TreemapCell[] => {
  const groups = [...Map.groupBy(bugs, (bug) => bug.project)]
    .map((group) => ({ project: group[0], count: group[1].length }))
    .sort((left, right) => right.count - left.count);
  const scale = (width * height) / bugs.length;
  const cells: TreemapCell[] = [];
  let left = 0;
  let top = 0;
  let start = 0;
  while (start < groups.length) {
    const isTall = height - top > width - left;
    const side = isTall ? width - left : height - top;
    const getWorstRatio = (rowArea: number, last: number) =>
      Math.max(
        (side * side * groups[start].count * scale) / (rowArea * rowArea),
        (rowArea * rowArea) / (side * side * groups[last].count * scale),
      );
    let end = start + 1;
    let rowArea = groups[start].count * scale;
    while (
      end < groups.length &&
      getWorstRatio(rowArea + groups[end].count * scale, end) <= getWorstRatio(rowArea, end - 1)
    ) {
      rowArea += groups[end].count * scale;
      end += 1;
    }
    const thickness = rowArea / side;
    let offset = 0;
    for (const group of groups.slice(start, end)) {
      const length = (group.count * scale) / thickness;
      cells.push({
        project: group.project,
        count: group.count,
        left: isTall ? left + offset : left,
        top: isTall ? top : top + offset,
        width: isTall ? length : thickness,
        height: isTall ? thickness : length,
      });
      offset += length;
    }
    if (isTall) top += thickness;
    else left += thickness;
    start = end;
  }
  return cells;
};

const LABEL_WIDTH_PX = 44;
const LABEL_HEIGHT_PX = 36;

interface TreemapProps {
  width: number;
  height: number;
  className: string;
  onHover: (cell: TreemapCell | undefined) => void;
}

const Treemap = (props: TreemapProps) => {
  const index = bugIndexContext.useParts();
  const matchedProjects = new Set(index.matches.map((bug) => bug.project));
  return (
    <div
      className={cn("relative", props.className)}
      style={{ aspectRatio: `${props.width} / ${props.height}` }}
      onPointerLeave={() => props.onHover(undefined)}
    >
      {getTreemap(index.bugs, props.width, props.height).map((cell) => (
        <button
          key={cell.project}
          type="button"
          tabIndex={-1}
          aria-label={`${cell.project}, ${cell.count} bugs`}
          aria-pressed={index.project === cell.project}
          onPointerEnter={() => props.onHover(cell)}
          onClick={() =>
            index.setProject(index.project === cell.project ? undefined : cell.project)
          }
          style={{
            left: `${(cell.left / props.width) * 100}%`,
            top: `${(cell.top / props.height) * 100}%`,
            width: `${(cell.width / props.width) * 100}%`,
            height: `${(cell.height / props.height) * 100}%`,
          }}
          className="group absolute cursor-pointer p-px outline-none"
        >
          <span
            className={cn(
              "flex size-full flex-col items-start overflow-hidden rounded-[3px] bg-foreground/10 text-left text-[0.6875rem] leading-3.5 transition-colors duration-150 ease-out group-hover:bg-foreground/20 group-aria-pressed:bg-foreground group-aria-pressed:text-background motion-reduce:transition-none",
              !matchedProjects.has(cell.project) && "opacity-40",
            )}
          >
            {cell.width >= LABEL_WIDTH_PX && cell.height >= LABEL_HEIGHT_PX && (
              <>
                <span className="mt-1.5 max-w-full truncate px-1.5 font-medium">
                  {cell.project}
                </span>
                <span className="px-1.5 text-faint tabular-nums group-aria-pressed:text-background/70">
                  {cell.count}
                </span>
              </>
            )}
          </span>
        </button>
      ))}
    </div>
  );
};

const BugIndexChart = () => {
  const index = bugIndexContext.useParts();
  const [hoveredCell, setHoveredCell] = useState<TreemapCell>();
  return (
    <figure aria-hidden className="flex flex-col gap-2.5">
      <Treemap width={596} height={298} className="max-sm:hidden" onHover={setHoveredCell} />
      <Treemap width={342} height={342} className="sm:hidden" onHover={setHoveredCell} />
      <figcaption className="flex h-5 min-w-0 gap-2 text-sm text-faint">
        {hoveredCell ? (
          <>
            <span className="truncate font-medium text-foreground">{hoveredCell.project}</span>
            <span className="shrink-0 tabular-nums">
              {hoveredCell.count} {hoveredCell.count === 1 ? "bug" : "bugs"}
            </span>
          </>
        ) : (
          `${index.bugs.length} bugs in ${new Set(index.bugs.map((bug) => bug.project)).size} projects.`
        )}
      </figcaption>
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
  Chart: BugIndexChart,
  Tabs: BugIndexTabs,
  Search: BugIndexSearch,
  List: BugIndexList,
};
