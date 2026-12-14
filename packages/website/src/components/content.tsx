import type { ContentBlock, ContentSection } from "@/lib/site-data";
import { Code } from "./code";
import { Diff } from "./diff";
import { Section } from "./section";
import { cn } from "cn";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";
import { Table } from "@/components/ui/table";

interface TextProps {
  text: string;
}

const LINK = /\[([^\]]+)\]\(([^)]+)\)/;

const Text = (props: TextProps) =>
  props.text
    .split("`")
    .map((part, index) => ({ part, isCode: index % 2 === 1, offset: index }))
    .map((piece) =>
      piece.isCode ? (
        <InlineCode key={piece.offset}>{piece.part}</InlineCode>
      ) : (
        piece.part
          .split(LINK)
          .map((part, index) => ({ part, order: index }))
          .map((linked, _index, parts) =>
            linked.order % 3 === 1 ? (
              <Link key={`${piece.offset} ${linked.order}`} href={parts[linked.order + 1].part}>
                {linked.part}
              </Link>
            ) : linked.order % 3 === 2 ? null : (
              linked.part.replaceAll("'", "’").replaceAll(/(?<!\S)-(?=\d)/g, "−")
            ),
          )
      ),
    );

interface BlockProps {
  block: ContentBlock;
}

const Block = (props: BlockProps) => {
  const block = props.block;
  if (block.kind === "heading") {
    return (
      <h3 className="mt-4 scroll-m-4 text-balance text-foreground">
        <Text text={block.text} />
      </h3>
    );
  }
  if (block.kind === "paragraph") {
    return (
      <p className="text-pretty">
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
          <Table.HeadCell key={cell}>{cell}</Table.HeadCell>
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
                        ? block.header[entry.order]
                        : undefined
                    }
                  >
                    {entry.order === 0 ? (
                      <div className="sm:w-max sm:max-w-72">
                        <Text text={entry.cell} />
                      </div>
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
