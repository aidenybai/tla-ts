import { use } from "react";
import { listings } from "virtual:bugs";
import { bugsHead } from "virtual:site-data";
import NotFound from "@/app/404/page";
import { Article } from "@/components/article";
import { Content, ContentBlocks } from "@/components/content";
import { Docs } from "@/components/docs";
import { Footer } from "@/components/footer";
import { BugIndex } from "@/components/bug-index";
import { BugSource } from "@/components/found-bugs";
import { bugSectionsContext } from "@/lib/bug-sections";
import type { ContentSection } from "@/lib/site-data";
import { BUGS_ROUTE, getCurrentRoute, type PageProps } from "@/router";
import { TitleText } from "@/components/ui/title-text";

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
            <BugSource bug={study} />
            <Docs.Title>
              <TitleText text={study.title} />
            </Docs.Title>
            <Docs.Summary>
              <ContentBlocks blocks={[{ kind: "paragraph", text: study.summary }]} />
            </Docs.Summary>
            <Docs.Body>
              <Content sections={study.sections} />
            </Docs.Body>
          </>
        ) : (
          <>
            <div className="relative z-10">
              <Docs.Title>
                {bugsHead.title}{" "}
                <span className="text-faint tabular-nums">
                  {listings.length.toLocaleString("en-US")}
                </span>
              </Docs.Title>
              <Docs.Summary>
                <p>{bugsHead.summary}</p>
              </Docs.Summary>
            </div>
            <Docs.Body>
              <BugIndex.Root bugs={listings}>
                <BugIndex.Map />
                <div className="@container grid grid-cols-1 gap-3">
                  <BugIndex.Tabs />
                  <BugIndex.Search />
                </div>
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
