import { bugSections, npmBugs } from "virtual:bugs";
import { bugsHead, featuredBugs } from "virtual:site-data";
import NotFound from "@/app/404/page";
import { Article } from "@/components/article";
import { Content, ContentBlocks } from "@/components/content";
import { Docs } from "@/components/docs";
import { Footer } from "@/components/footer";
import { BugSource, FoundBugs } from "@/components/found-bugs";
import { BUGS_ROUTE, getCurrentRoute, type PageProps } from "@/router";

const listings = [...featuredBugs, ...npmBugs];
const route = import.meta.env.SSR ? undefined : getCurrentRoute();
const studies = await Promise.all(
  listings
    .filter((bug) => route === undefined || route === `${BUGS_ROUTE}/${bug.slug}`)
    .map(async (bug) => ({ ...bug, sections: await bugSections[bug.slug]() })),
);

const Page = (props: PageProps) => {
  const slug = props.route.slice(BUGS_ROUTE.length + 1);
  const study = studies.find((bug) => bug.slug === slug);
  if (slug !== "" && !study) return <NotFound />;
  return (
    <Article.Root>
      <Article.Navigation>
        <Article.Home />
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
            <Docs.Title>{bugsHead.title}</Docs.Title>
            <Docs.Summary>
              <p>{bugsHead.summary}</p>
            </Docs.Summary>
            <Docs.Body>
              <FoundBugs bugs={listings} />
            </Docs.Body>
          </>
        )}
      </div>
      <Footer />
    </Article.Root>
  );
};

export default Page;
