import { chapters } from "virtual:docs";
import NotFound from "@/app/404/page";
import { Docs } from "@/components/docs";
import { Content, ContentBlocks } from "@/components/content";
import { Footer } from "@/components/footer";
import { MazeFigure } from "@/components/maze-figures";
import { DOCS_SLUGS, getDocsSlug } from "@/lib/docs";
import type { PageProps } from "@/router";

const TITLES = Object.fromEntries(DOCS_SLUGS.map((slug) => [slug, chapters[slug].title]));

const renderFigure = (name: string, caption: string) => (
  <MazeFigure name={name} caption={caption} />
);

const Page = (props: PageProps) => {
  const slug = getDocsSlug(props.route);
  if (!(slug in chapters)) return <NotFound />;
  const chapter = chapters[slug];
  return (
    <Docs.Root>
      <Docs.Pages slug={slug} titles={TITLES} />
      <div id="content">
        <Docs.Title>{chapter.title}</Docs.Title>
        <Docs.Summary>
          <ContentBlocks blocks={[{ kind: "paragraph", text: chapter.summary }]} />
        </Docs.Summary>
        <Docs.Body>
          <ContentBlocks blocks={chapter.blocks} renderFigure={renderFigure} />
          <Content sections={chapter.sections} renderFigure={renderFigure} />
        </Docs.Body>
        <Docs.Turn slug={slug} titles={TITLES} />
      </div>
      <Footer />
    </Docs.Root>
  );
};

export default Page;
