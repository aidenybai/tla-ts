import type { ContentBlock, ContentSection } from "@/lib/site-data";
import { Code } from "./code";
import { Section } from "./section";
import { InlineCode } from "@/components/ui/inline-code";
import { Table } from "@/components/ui/table";

interface TextProps {
  text: string;
}

const Text = (props: TextProps) =>
  props.text
    .split("`")
    .map((part, index) => ({ part, isCode: index % 2 === 1, offset: index }))
    .map((piece) =>
      piece.isCode ? (
        <InlineCode key={piece.offset}>{piece.part}</InlineCode>
      ) : (
        piece.part.replaceAll("'", "’").replaceAll(/(?<!\S)-(?=\d)/g, "−")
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
  return (
    <Table.Root>
      <Table.Head>
        {block.header.map((cell) => (
          <Table.HeadCell key={cell}>{cell}</Table.HeadCell>
        ))}
      </Table.Head>
      <Table.Body>
        {block.rows.map((row) => (
          <Table.Row key={row[0]}>
            {row.map((cell) => (
              <Table.Cell key={cell} className="sm:first:whitespace-nowrap">
                <Text text={cell} />
              </Table.Cell>
            ))}
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  );
};

interface ContentProps {
  sections: ContentSection[];
}

export const Content = (props: ContentProps) =>
  props.sections.map((section) => (
    <Section.Root key={section.title}>
      <Section.Title>{section.title}</Section.Title>
      {section.blocks
        .map((block, index) => ({ block, order: index }))
        .map((item) => (
          <Block key={item.order} block={item.block} />
        ))}
    </Section.Root>
  ));
