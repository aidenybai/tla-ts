import { bugSections, npmBugs } from "virtual:bugs";
import { bugsHead, featuredBugs } from "virtual:site-data";
import NotFound from "@/app/404/page";
import { Article } from "@/components/article";
import { Content, ContentBlocks } from "@/components/content";
import { Docs } from "@/components/docs";
import { Footer } from "@/components/footer";
import { BugIndex } from "@/components/bug-index";
import { BugCards, BugSource } from "@/components/found-bugs";
import { BUGS_ROUTE, getCurrentRoute, type PageProps } from "@/router";

const PINNED_COUNT = 3;
const listings = [...featuredBugs, ...npmBugs];
const route = import.meta.env.SSR ? undefined : getCurrentRoute();
const sectionCache = new Map<string, ReturnType<(typeof bugSections)[string]>>();
const loadSections = (slug: string) => {
  const cached = sectionCache.get(slug);
  if (cached !== undefined) return cached;
  const sections = bugSections[slug]();
  sectionCache.set(slug, sections);
  return sections;
};
const studies = await Promise.all(
  listings
    .filter((bug) => route === undefined || route === `${BUGS_ROUTE}/${bug.slug}`)
    .map(async (bug) => ({ ...bug, sections: await loadSections(bug.slug) })),
);

const Page = (props: PageProps) => {
  const slug = props.route.slice(BUGS_ROUTE.length + 1);
  const study = studies.find((bug) => bug.slug === slug);
  if (slug !== "" && !study) return <NotFound />;
  return (
    <Article.Root>
      <Article.Navigation>
        <Article.Back href={study ? BUGS_ROUTE : "/"}>{study ? "Bugs" : "Home"}</Article.Back>
      </Article.Navigation>
      <div id="content">
        {study ? (
          <>
            <BugSource bug={study} />
            <Docs.Title>{study.title}</Docs.Title>
            <Docs.Summary>
              <ContentBlocks blocks={[{ kind: "paragraph", text: study.summary }]} />
            </Docs.Summary>
            <Docs.Body>
              <Content sections={study.sections} />
            </Docs.Body>
          </>
        ) : (
          <>
            <Docs.Title>
              {bugsHead.title} <span className="text-faint tabular-nums">{listings.length}</span>
            </Docs.Title>
            <Docs.Summary>
              <p>{bugsHead.summary}</p>
            </Docs.Summary>
            <Docs.Body>
              <BugCards bugs={featuredBugs.slice(0, PINNED_COUNT)} />
              <BugIndex.Root bugs={listings}>
                <BugIndex.Tabs />
                <BugIndex.Search />
                <BugIndex.List />
              </BugIndex.Root>
            </Docs.Body>
          </>
        )}
      </div>
      <Footer />
    </Article.Root>
  );
};

export default Page;
