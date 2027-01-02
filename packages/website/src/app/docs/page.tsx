import { chapters } from "virtual:docs";
import NotFound from "@/app/404/page";
import { Benchmarks } from "@/components/benchmarks";
import { Changelog } from "@/components/changelog";
import { Docs } from "@/components/docs";
import { Content, ContentBlocks } from "@/components/content";
import { Footer } from "@/components/footer";
import { CHANGELOG_SLUG, DOCS_SLUGS, getDocsSlug } from "@/lib/docs";
import { getCurrentRoute, type PageProps } from "@/router";
import { TitleText } from "@/components/ui/title-text";

const TITLES = Object.fromEntries(DOCS_SLUGS.map((slug) => [slug, chapters[slug].title]));

const releases =
  import.meta.env.SSR || getDocsSlug(getCurrentRoute()) === CHANGELOG_SLUG
    ? await import("virtual:changelog").then((loaded) => loaded.releases)
    : [];

const Page = (props: PageProps) => {
  const slug = getDocsSlug(props.route);
  if (!Object.hasOwn(chapters, slug)) return <NotFound />;
  const chapter = chapters[slug];
  const isBenchmarks = slug === "benchmarks";
  const isChangelog = slug === CHANGELOG_SLUG;
  return (
    <Docs.Root>
      <Docs.Pages slug={slug} titles={TITLES} />
      <div id="content" className="relative">
        <Docs.Title>
          <TitleText text={chapter.title} />
        </Docs.Title>
        {!isBenchmarks && !isChangelog && (
          <Docs.Summary>
            <ContentBlocks blocks={[{ kind: "paragraph", text: chapter.summary }]} />
          </Docs.Summary>
        )}
        {isChangelog && <Changelog.Versions releases={releases} />}
        <Docs.Body>
          <ContentBlocks blocks={chapter.blocks} />
          {isBenchmarks ? (
            <Benchmarks summary={chapter.summary} sections={chapter.sections} />
          ) : (
            <Content sections={chapter.sections} />
          )}
          {isChangelog &&
            releases.map((release) => (
              <Changelog.Release key={release.version} release={release} />
            ))}
        </Docs.Body>
        <Docs.Turn slug={slug} titles={TITLES} />
      </div>
      <Footer />
    </Docs.Root>
  );
};

export default Page;
