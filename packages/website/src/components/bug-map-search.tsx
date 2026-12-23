import { Autocomplete } from "@base-ui/react/autocomplete";
import { ScrollArea } from "@base-ui/react/scroll-area";
import { IconSearch, IconX } from "@pierre/icons";
import { useMemo, useState } from "react";
import { BugMap } from "@/components/bug-map";
import { ProjectLogo } from "@/components/found-bugs";
import { findBugs, splitMatches } from "@/lib/bug-search";
import type { BugPreview } from "@/lib/site-data";
import { BUGS_ROUTE } from "@/router";

const MAX_ROWS = 100;

const getStatus = (count: number, query: string) => {
  if (count === 0) return `No bugs match “${query.trim()}”`;
  if (count > MAX_ROWS) return `First ${MAX_ROWS} of ${count.toLocaleString("en-US")} bugs`;
  return count === 1 ? "1 bug" : `${count} bugs`;
};

interface BugRowProps {
  bug: BugPreview;
  query: string;
  isNamed: boolean;
}

const BugRow = (props: BugRowProps) => {
  const title = props.bug.title.replaceAll("`", "");
  return (
    <Autocomplete.Item
      value={props.bug}
      render={<a href={`${BUGS_ROUTE}/${props.bug.slug}`} tabIndex={-1} />}
      aria-label={`${props.bug.project}. ${title}`}
      className="block scroll-my-8 rounded-lg px-3 py-1.5 outline-none select-none data-highlighted:bg-foreground/8"
    >
      {props.isNamed && (
        <span className="flex items-center gap-1.5 text-sm text-foreground">
          <ProjectLogo bug={props.bug} className="size-[14px]" />
          <span className="truncate">{props.bug.project}</span>
        </span>
      )}
      <span className="line-clamp-2 text-xs/5 text-muted-foreground">
        {splitMatches(title, props.query).map((piece) =>
          piece.isMatch ? (
            <mark key={piece.order} className="bg-transparent font-medium text-foreground">
              {piece.part}
            </mark>
          ) : (
            piece.part
          ),
        )}
      </span>
    </Autocomplete.Item>
  );
};

export const SearchableBugMap = () => {
  const [query, setQuery] = useState("");
  const [spotlight, setSpotlight] = useState<BugPreview>();
  const matches = useMemo(() => findBugs(query), [query]);
  const rows = matches.slice(0, MAX_ROWS);
  return (
    <>
      <BugMap matches={matches} spotlight={spotlight} />
      <Autocomplete.Root
        items={rows}
        mode="none"
        value={query}
        onValueChange={(value, details) => {
          if (details.reason !== "item-press") setQuery(value);
        }}
        itemToStringValue={(bug) => bug.project}
        openOnInputClick
        autoHighlight
        onItemHighlighted={(bug, details) =>
          setSpotlight(details.reason === "none" ? undefined : bug)
        }
        onOpenChange={(isOpen, details) => {
          if (!isOpen) setSpotlight(undefined);
          if (details.reason === "escape-key") setQuery("");
        }}
      >
        <Autocomplete.InputGroup className="relative mx-auto flex w-[calc(100%-3rem)] max-w-[596px] items-center">
          <IconSearch className="pointer-events-none absolute left-3 size-4 text-faint" />
          <Autocomplete.Input
            aria-label="Search bugs"
            placeholder="Search bugs"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            className="h-9 w-full min-w-0 rounded-lg border bg-card pr-9 pl-9 text-sm text-foreground outline-none placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint pointer-coarse:h-11 pointer-coarse:text-base"
          />
          <Autocomplete.Clear
            aria-label="Clear search"
            className="absolute right-1.5 grid size-6 text-muted-foreground cursor-pointer place-items-center rounded-full outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-faint pointer-coarse:right-0 pointer-coarse:size-10"
          >
            <IconX aria-hidden className="size-3.5" />
          </Autocomplete.Clear>
        </Autocomplete.InputGroup>
        <Autocomplete.Portal>
          <Autocomplete.Positioner
            side="bottom"
            sideOffset={8}
            collisionPadding={8}
            className="isolate z-50 outline-none"
          >
            <Autocomplete.Popup className="w-(--anchor-width) origin-(--transform-origin) overflow-hidden rounded-xl bg-popover font-sans text-muted-foreground shadow-md ring-1 ring-foreground/10 outline-none transition-[opacity,scale] duration-150 ease-(--ease-out) data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:ease-(--ease-exit) data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none">
              <ScrollArea.Root className="relative before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:z-1 before:h-8 before:bg-linear-to-b before:from-popover before:opacity-0 before:transition-opacity after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-8 after:bg-linear-to-t after:from-popover after:opacity-0 after:transition-opacity data-overflow-y-end:after:opacity-100 data-overflow-y-start:before:opacity-100">
                <ScrollArea.Viewport
                  tabIndex={-1}
                  className="max-h-[min(11rem,var(--available-height)-3rem)] overscroll-contain outline-none"
                >
                  <Autocomplete.List aria-label="Bugs" className="p-1 outline-none empty:hidden">
                    {rows.map((bug, index) => (
                      <BugRow
                        key={bug.slug}
                        bug={bug}
                        query={query}
                        isNamed={rows[index - 1]?.project !== bug.project}
                      />
                    ))}
                  </Autocomplete.List>
                </ScrollArea.Viewport>
                <ScrollArea.Scrollbar className="z-2 flex w-2 justify-center py-1">
                  <ScrollArea.Thumb className="w-1 rounded-full bg-foreground/20" />
                </ScrollArea.Scrollbar>
              </ScrollArea.Root>
              <div className="flex items-center justify-between gap-4 border-t px-4 py-2 text-xs">
                <Autocomplete.Status className="min-w-0 truncate">
                  {getStatus(matches.length, query)}
                </Autocomplete.Status>
                <p aria-hidden className="shrink-0 pointer-coarse:hidden">
                  ↑↓ to browse, Enter to open
                </p>
              </div>
            </Autocomplete.Popup>
          </Autocomplete.Positioner>
        </Autocomplete.Portal>
      </Autocomplete.Root>
    </>
  );
};
