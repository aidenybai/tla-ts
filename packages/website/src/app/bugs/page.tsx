import { bugs } from "virtual:bugs";
import NotFound from "@/app/404/page";
import { Article } from "@/components/article";
import { Content, ContentBlocks } from "@/components/content";
import { Docs } from "@/components/docs";
import { Footer } from "@/components/footer";
import { BugSource, FoundBugs } from "@/components/found-bugs";
import { BUGS_ROUTE, type PageProps } from "@/router";

const Page = (props: PageProps) => {
  const slug = props.route.slice(BUGS_ROUTE.length + 1);
  if (slug !== "" && !Object.hasOwn(bugs, slug)) return <NotFound />;
  return (
    <Article.Root>
      <Article.Navigation>
        <Article.Home />
      </Article.Navigation>
      <div id="content">
        {slug === "" ? (
          <>
            <Docs.Title>Bugs found</Docs.Title>
            <Docs.Summary>
              <p>TLA-ts found these bugs in popular TypeScript projects.</p>
            </Docs.Summary>
            <Docs.Body>
              <FoundBugs />
            </Docs.Body>
          </>
        ) : (
          <>
            <BugSource slug={slug} />
            <Docs.Title>{bugs[slug].title}</Docs.Title>
            <Docs.Summary>
              <ContentBlocks blocks={[{ kind: "paragraph", text: bugs[slug].summary }]} />
            </Docs.Summary>
            <Docs.Body>
              <Content sections={bugs[slug].sections} />
            </Docs.Body>
          </>
        )}
      </div>
      <Footer />
    </Article.Root>
  );
};

export default Page;
