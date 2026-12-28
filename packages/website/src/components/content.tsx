import { lazy, Suspense, useMemo, useState } from "react";
import type { OutputRow } from "@/lib/output-rows";
import type { BugModelBlock, ContentBlock, ContentSection } from "@/lib/site-data";
import { Code, type ModelView } from "./code";
import { Diff } from "./diff";
import { Section } from "./section";
import { cn } from "cn";
import { getInlineParts } from "@/lib/inline-parts";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";
import { NumberText } from "@/components/ui/number-text";
import { Spinner } from "@/components/ui/spinner";
import { Table } from "@/components/ui/table";

const BugChart = lazy(() => import("./bug-chart").then((loaded) => ({ default: loaded.BugChart })));

interface TextProps {
  text: string;
}

const UNIT_SPACE = /(?<=\d) (?=(?:s|ms|KB|MB|GB)\b)/g;
const NUMBER_CELL = /^[\d.,]+(?: s|×)?$/;

const Text = (props: TextProps) =>
  getInlineParts(props.text).map((part) => {
    if (part.href !== undefined)
      return (
        <Link key={part.offset} href={part.href}>
          <Text text={part.text} />
        </Link>
      );
    if (part.code) return <InlineCode key={part.offset}>{part.text}</InlineCode>;
    return part.text
      .replaceAll("'", "’")
      .replaceAll(/(?<!\S)-(?=\d)/g, "−")
      .replaceAll(UNIT_SPACE, "\u00a0");
  });

const BugModel = (props: BugModelBlock) => {
  const [view, setView] = useState<ModelView>("typescript");
  const rows = useMemo(() => {
    const lines = props.tla.lines.map((_tokens, index): OutputRow => ({
      kind: "line",
      number: index + 1,
    }));
    return props.hiddenLines === 0
      ? lines
      : lines.concat({
          kind: "comment",
          text: `\\* ${props.hiddenLines.toLocaleString("en-US")} more lines for the package and runtime`,
        });
  }, [props.tla, props.hiddenLines]);
  const shownCount = props.search.listedStates.length;
  const columns = shownCount > 2 ? 2 : 1;
  return (
    <Code.Root
      source={view === "tla" ? props.tla : props.typescript}
      rows={view === "tla" ? rows : undefined}
    >
      <Code.Header>
        <div className="flex-1 max-sm:contents">
          <Code.Views view={view} setView={setView} />
        </div>
        {view !== "statechart" && <Code.Copy key={view} />}
        {view === "statechart" && shownCount < props.stateCount && (
          <span className="text-faint tabular-nums">
            {shownCount.toLocaleString("en-US")} of {props.stateCount.toLocaleString("en-US")}{" "}
            states
          </span>
        )}
      </Code.Header>
      {view === "statechart" ? (
        <div
          className={cn(
            "relative -mx-4 -mt-2 -mb-4 grid w-[calc(100%+2rem)] place-items-center",
            columns === 2 ? "h-[49rem] sm:h-[43rem]" : "h-[27.5rem] sm:h-88",
          )}
        >
          <Suspense fallback={<Spinner className="size-5 text-muted-foreground" />}>
            <BugChart search={props.search} columns={columns} />
          </Suspense>
        </div>
      ) : (
        <Code.Content />
      )}
    </Code.Root>
  );
};

interface BlockProps {
  block: ContentBlock;
}

const Block = (props: BlockProps) => {
  const block = props.block;
  if (block.kind === "heading") {
    return (
      <h3 className="mt-4 scroll-m-4 font-serif text-balance text-foreground italic">
        <Text text={block.text} />
      </h3>
    );
  }
  if (block.kind === "paragraph") {
    return (
      <p className="text-pretty wrap-anywhere">
        <Text text={block.text} />
      </p>
    );
  }
  if (block.kind === "list") {
    const List = block.isOrdered ? "ol" : "ul";
    return (
      <List
        className={cn(
          "flex flex-col gap-1.5 pl-5 text-pretty marker:text-faint",
          block.isOrdered ? "list-decimal" : "list-disc",
        )}
      >
        {block.items
          .map((item, index) => ({ item, order: index }))
          .map((entry) => (
            <li key={entry.order}>
              <Text text={entry.item} />
            </li>
          ))}
      </List>
    );
  }
  if (block.kind === "model") return <BugModel {...block} />;
  if (block.kind === "code") {
    return (
      <Code.Root source={block.source}>
        <Code.Content />
        <Code.Actions>
          <Code.Copy />
        </Code.Actions>
      </Code.Root>
    );
  }
  if (block.kind === "diff") {
    return (
      <Diff.Root>
        <Diff.Header path={block.path} hunks={block.hunks} />
        {block.hunks.map((hunk) => (
          <Diff.Hunk key={hunk.lines[0].number} hunk={hunk} />
        ))}
      </Diff.Root>
    );
  }
  return (
    <Table.Root>
      <Table.Head>
        {block.header.map((cell) => (
          <Table.HeadCell key={cell}>
            <Text text={cell} />
          </Table.HeadCell>
        ))}
      </Table.Head>
      <Table.Body>
        {block.rows
          .map((row, index) => ({ row, order: index }))
          .map((item) => (
            <Table.Row key={item.order}>
              {item.row
                .map((cell, index) => ({ cell, order: index }))
                .map((entry) => (
                  <Table.Cell
                    key={entry.order}
                    label={
                      entry.order > 0 && block.header.length > 2
                        ? block.header[entry.order].replaceAll("`", "")
                        : undefined
                    }
                  >
                    {entry.order === 0 ? (
                      <div className="sm:w-max sm:max-w-72">
                        <Text text={entry.cell} />
                      </div>
                    ) : NUMBER_CELL.test(entry.cell) ? (
                      <NumberText>
                        <Text text={entry.cell} />
                      </NumberText>
                    ) : (
                      <Text text={entry.cell} />
                    )}
                  </Table.Cell>
                ))}
            </Table.Row>
          ))}
      </Table.Body>
    </Table.Root>
  );
};

interface BlocksProps {
  blocks: ContentBlock[];
}

export const ContentBlocks = (props: BlocksProps) =>
  props.blocks
    .map((block, index) => ({ block, order: index }))
    .map((item) => <Block key={item.order} block={item.block} />);

interface ContentProps {
  sections: ContentSection[];
}

export const Content = (props: ContentProps) =>
  props.sections.map((section) => (
    <Section.Root key={section.title}>
      <Section.Title>{section.title}</Section.Title>
      <ContentBlocks blocks={section.blocks} />
    </Section.Root>
  ));
