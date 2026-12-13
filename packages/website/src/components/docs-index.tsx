import type { ReactNode } from "react";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";
import { Table } from "@/components/ui/table";
import { getDocsRoute } from "@/lib/docs";

interface DocsPage {
  slug: string;
  title: string;
  summary: ReactNode;
}

const PAGES: DocsPage[] = [
  {
    slug: "quickstart",
    title: "Check your first file",
    summary: "One run, its failure and the fix",
  },
  {
    slug: "state-and-actions",
    title: "State and actions",
    summary: (
      <>
        What <InlineCode>let</InlineCode> and <InlineCode>export</InlineCode> mean to the checker
      </>
    ),
  },
  { slug: "invariants", title: "Invariants and checks", summary: "The rules you export" },
  { slug: "types-and-bounds", title: "Types and bounds", summary: "The values each type takes" },
  {
    slug: "temporal-properties",
    title: "Temporal properties",
    summary: (
      <>
        Tags such as <InlineCode>@always</InlineCode> and <InlineCode>@fair</InlineCode>
      </>
    ),
  },
  { slug: "cli", title: "CLI reference", summary: "Every option and exit status" },
  {
    slug: "api",
    title: "API reference",
    summary: (
      <>
        <InlineCode>compile</InlineCode>, <InlineCode>check</InlineCode> and{" "}
        <InlineCode>prove</InlineCode>
      </>
    ),
  },
  { slug: "errors", title: "Errors", summary: "The classes TLA-ts throws" },
];

export const DocsIndex = () => (
  <Table.Root>
    <Table.Head>
      <Table.HeadCell>Page</Table.HeadCell>
      <Table.HeadCell>Covers</Table.HeadCell>
    </Table.Head>
    <Table.Body>
      {PAGES.map((page) => (
        <Table.Row key={page.slug}>
          <Table.Cell className="whitespace-nowrap max-sm:pointer-coarse:[&_a]:py-3.5">
            <Link href={getDocsRoute(page.slug)}>{page.title}</Link>
          </Table.Cell>
          <Table.Cell className="text-pretty">{page.summary}</Table.Cell>
        </Table.Row>
      ))}
    </Table.Body>
  </Table.Root>
);
