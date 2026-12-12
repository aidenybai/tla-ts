import { chapters } from "virtual:docs";
import NotFound from "@/app/404/page";
import { Content, ContentBlocks } from "@/components/content";
import { Docs } from "@/components/docs";
import { Reader } from "@/components/reader";
import { DOCS_GROUPS, DOCS_SLUGS, getDocsSlug } from "@/lib/docs";
import type { PageProps } from "@/router";

const Page = (props: PageProps) => {
  const slug = getDocsSlug(props.route);
  const group = DOCS_GROUPS.find((part) => part.slugs.includes(slug));
  if (!group) return <NotFound />;
  const chapter = chapters[slug];
  const index = DOCS_SLUGS.indexOf(slug);
  const neighbors = { previous: DOCS_SLUGS[index - 1], next: DOCS_SLUGS[index + 1] };
  return (
    <Reader>
      <Reader.Sidebar label="Pages">
        <Docs.Pages slug={slug} />
      </Reader.Sidebar>
      <Reader.Toolbar group={group.title} title={chapter.title}>
        <Docs.Arrows {...neighbors} />
      </Reader.Toolbar>
      <Reader.Sheet>
        <Reader.Heading>
          <Reader.Metadata>
            {chapter.words} words <span aria-hidden>|</span> TLA-ts docs
          </Reader.Metadata>
          <Reader.Title>{chapter.title}</Reader.Title>
          <ContentBlocks blocks={[{ kind: "paragraph", text: chapter.summary }]} />
        </Reader.Heading>
        {(slug === "introduction" || slug === "quickstart") && <Docs.Counter />}
        <Reader.Body>
          <ContentBlocks blocks={chapter.blocks} />
          <Content sections={chapter.sections} />
        </Reader.Body>
        <Docs.Turn {...neighbors} />
      </Reader.Sheet>
    </Reader>
  );
};

export default Page;
