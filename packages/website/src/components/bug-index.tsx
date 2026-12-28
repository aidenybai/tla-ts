import { IconChevronSm, IconSearch } from "@pierre/icons";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import { BugMap } from "@/components/bug-map";
import { BugMapFrame, BugName, FixLink, ProjectLogo, ProjectStats } from "@/components/found-bugs";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { BugListing } from "@/lib/site-data";
import { createPartsContext } from "@/lib/utils";
import { TitleText } from "@/components/ui/title-text";

type PointedRow = { kind: "bug"; slug: string } | { kind: "project"; project: string };

interface BugIndexState {
  query: string;
  setQuery: (query: string) => void;
  matches: BugListing[];
  pointed: PointedRow | undefined;
  setPointed: (row: PointedRow | undefined) => void;
}

const bugIndexContext = createPartsContext<BugIndexState>("BugIndex.Root");

interface BugIndexRootProps {
  bugs: BugListing[];
  children: ReactNode;
}

const BugIndexRoot = (props: BugIndexRootProps) => {
  const [query, setQuery] = useState("");
  const [pointed, setPointed] = useState<PointedRow>();
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = props.bugs.filter((bug) => {
    const text = `${bug.project} ${bug.title} ${bug.summary}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  return (
    <bugIndexContext.PartsContext value={{ query, setQuery, matches, pointed, setPointed }}>
      {props.children}
    </bugIndexContext.PartsContext>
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
    <label className="relative flex min-w-0 items-center">
      <IconSearch className="pointer-events-none absolute left-4.5 size-4 text-faint @max-[8rem]:hidden" />
      <input
        ref={input}
        type="search"
        aria-label="Search bugs"
        placeholder="Search bugs"
        value={index.query}
        onChange={(event) => index.setQuery(event.target.value)}
        className={cn(
          "h-11 min-w-0 w-full rounded-[0.875rem] border bg-card pr-3 pl-11 text-sm text-foreground @max-[8rem]:px-1 outline-none placeholder:text-faint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-faint @max-[35rem]:text-base [&::-webkit-search-cancel-button]:appearance-none",
          index.matches.length > 0 && "rounded-b-none",
        )}
      />
    </label>
  );
};

const BugIndexMap = () => {
  const index = bugIndexContext.useParts();
  const isBeside = useMediaQuery("(min-width: 64rem)");
  const pointed = index.pointed;
  return (
    <BugMapFrame className="lg:sticky lg:top-0 lg:z-40 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:ml-0 lg:h-svh lg:w-full">
      {index.matches.length ? (
        <BugMap
          matches={
            pointed?.kind === "project"
              ? index.matches.filter((bug) => bug.project === pointed.project)
              : index.matches
          }
          pointedSlug={pointed?.kind === "bug" ? pointed.slug : undefined}
          isTall={isBeside}
        />
      ) : (
        <p role="status" className="m-auto max-h-full overflow-auto p-4 text-center wrap-anywhere">
          No bugs match “{index.query.trim()}”.
        </p>
      )}
    </BugMapFrame>
  );
};

const ROW_HEIGHT_PX = 40;
const LIST_BORDER_PX = 1;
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

const STATS_CLASS_NAME = "w-16 gap-0 @max-[35rem]:hidden [&>[title='GitHub_stars']]:hidden";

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
  const point = (row: IndexRow) =>
    index.setPointed(
      row.kind === "bug"
        ? { kind: "bug", slug: row.bug.slug }
        : { kind: "project", project: row.bug.project },
    );
  const positions =
    virtualRows.length > 0
      ? virtualRows.map((row) => row.index)
      : indexRows.slice(0, PRERENDERED_ROWS).map((_row, position) => position);
  return (
    <div
      ref={listRef}
      className="@container relative overflow-hidden rounded-b-[0.875rem] border border-t-0 font-sans text-sm"
      style={{ height: virtualizer.getTotalSize() + LIST_BORDER_PX }}
    >
      <ul
        className="absolute inset-x-0 top-0"
        onPointerLeave={() => index.setPointed(undefined)}
        onBlur={() => index.setPointed(undefined)}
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
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") point(row);
              }}
              onFocus={(event) => {
                if (event.target.matches(":focus-visible")) point(row);
              }}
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
  Search: BugIndexSearch,
  Map: BugIndexMap,
  List: BugIndexList,
};
