import { chapters } from "virtual:docs";
import NotFound from "@/app/404/page";
import { Benchmarks } from "@/components/benchmarks";
import { Docs } from "@/components/docs";
import { Content, ContentBlocks } from "@/components/content";
import { Footer } from "@/components/footer";
import { DOCS_SLUGS, getDocsSlug } from "@/lib/docs";
import type { PageProps } from "@/router";
import { TitleText } from "@/components/ui/title-text";

const TITLES = Object.fromEntries(DOCS_SLUGS.map((slug) => [slug, chapters[slug].title]));

const Page = (props: PageProps) => {
  const slug = getDocsSlug(props.route);
  if (!(slug in chapters)) return <NotFound />;
  const chapter = chapters[slug];
  const isBenchmarks = slug === "benchmarks";
  return (
    <Docs.Root>
      <Docs.Pages slug={slug} titles={TITLES} />
      <div id="content">
        <Docs.Title>
          <TitleText text={chapter.title} />
        </Docs.Title>
        {!isBenchmarks && (
          <Docs.Summary>
            <ContentBlocks blocks={[{ kind: "paragraph", text: chapter.summary }]} />
          </Docs.Summary>
        )}
        <Docs.Body>
          <ContentBlocks blocks={chapter.blocks} />
          {isBenchmarks ? (
            <Benchmarks summary={chapter.summary} sections={chapter.sections} />
          ) : (
            <Content sections={chapter.sections} />
          )}
        </Docs.Body>
        <Docs.Turn slug={slug} titles={TITLES} />
      </div>
      <Footer />
    </Docs.Root>
  );
};

export default Page;
