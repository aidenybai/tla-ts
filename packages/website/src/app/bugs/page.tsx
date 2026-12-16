import { use } from "react";
import { npmBugs } from "virtual:bugs";
import { bugsHead, featuredBugs } from "virtual:site-data";
import NotFound from "@/app/404/page";
import { Article } from "@/components/article";
import { Content, ContentBlocks } from "@/components/content";
import { Docs } from "@/components/docs";
import { Footer } from "@/components/footer";
import { BugIndex } from "@/components/bug-index";
import { BugCards, FixLink, ProjectLogo } from "@/components/found-bugs";
import { bugSectionsContext } from "@/lib/bug-sections";
import type { ContentSection } from "@/lib/site-data";
import { BUGS_ROUTE, getCurrentRoute, type PageProps } from "@/router";

const PINNED_COUNT = 3;
const listings = [...featuredBugs, ...npmBugs];
const route = import.meta.env.SSR ? undefined : getCurrentRoute();
const getSlug = (bugRoute: string) => bugRoute.slice(BUGS_ROUTE.length + 1);
const fetchedSections =
  route !== undefined && listings.some((bug) => bug.slug === getSlug(route))
    ? await fetch(`${route}.json`).then((response): Promise<ContentSection[]> => response.json())
    : undefined;

const Page = (props: PageProps) => {
  const slug = getSlug(props.route);
  const bug = listings.find((listing) => listing.slug === slug);
  const sections = use(bugSectionsContext) ?? fetchedSections;
  const study = bug && sections ? { ...bug, sections } : undefined;
  if (slug !== "" && !study) return <NotFound />;
  return (
    <Article.Root>
      <Article.Navigation>
        <Article.Back href={study ? BUGS_ROUTE : "/"}>{study ? "Bugs" : "Home"}</Article.Back>
      </Article.Navigation>
      <div id="content">
        {study ? (
          <>
            <p className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="flex items-center gap-2 text-foreground">
                <ProjectLogo bug={study} className="h-4 w-6" />
                {study.project}
              </span>
              <BugIndex.Stats bug={study} />
              <FixLink bug={study} />
            </p>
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
