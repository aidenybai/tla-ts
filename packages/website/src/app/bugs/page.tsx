import { use } from "react";
import { archived, listings } from "virtual:bugs";
import { bugsHead } from "virtual:site-data";
import NotFound from "@/app/404/page";
import { Article } from "@/components/article";
import { Content, ContentBlocks } from "@/components/content";
import { Docs } from "@/components/docs";
import { Footer } from "@/components/footer";
import { BugIndex } from "@/components/bug-index";
import { BugSource } from "@/components/found-bugs";
import { bugSectionsContext } from "@/lib/bug-sections";
import { CopyPrompt } from "@/components/project-links";
import { buttonVariants } from "@/components/ui/button-variants";
import { ScrollFade } from "@/components/scroll-fade";
import type { ContentSection } from "@/lib/site-data";
import { BUGS_ROUTE, getCurrentRoute, type PageProps } from "@/router";
import { TitleText } from "@/components/ui/title-text";

const route = import.meta.env.SSR ? undefined : getCurrentRoute();
const getSlug = (bugRoute: string) => bugRoute.slice(BUGS_ROUTE.length + 1);
const getReport = (slug: string) =>
  listings.find((listing) => listing.slug === slug) ??
  archived.find((listing) => listing.slug === slug);
const fetchedSections =
  route !== undefined && getReport(getSlug(route))
    ? await fetch(`${route}.json`).then((response): Promise<ContentSection[]> => response.json())
    : undefined;

const Page = (props: PageProps) => {
  const slug = getSlug(props.route);
  const bug = getReport(slug);
  const sections = use(bugSectionsContext) ?? fetchedSections;
  const study = bug && sections ? { ...bug, sections } : undefined;
  if (slug !== "" && !study) return <NotFound />;
  if (!study)
    return (
      <main
        id="content"
        className="mx-auto flex max-w-[644px] flex-col gap-8 px-6 py-16 wrap-anywhere text-prose sm:py-28 lg:grid lg:max-w-none lg:grid-cols-[minmax(0,36rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-10 lg:py-0 lg:pr-0 lg:pl-10 xl:pl-16"
      >
        <ScrollFade />
        <BugIndex.Root bugs={listings}>
          <div className="lg:pt-20">
            <Article.Back href="/">Home</Article.Back>
            <div className="mt-8 mb-5">
              <Docs.Title>
                {bugsHead.title}{" "}
                <span className="text-faint tabular-nums">
                  {listings.length.toLocaleString("en-US")}
                </span>
              </Docs.Title>
              <Docs.Summary>
                <p className="text-pretty">
                  {bugsHead.summary} Give your coding agent the prompt to find, audit or submit one.
                </p>
              </Docs.Summary>
            </div>
            <div className="flex flex-wrap gap-2 lg:mb-6">
              <CopyPrompt text="Read https://tla-ts.com/bugs.md, then help me find, audit or submit a bug." />
              <a href="/bugs.md" className={buttonVariants()}>
                Read the instructions
              </a>
            </div>
          </div>
          <BugIndex.Map />
          <div className="flex min-w-0 flex-col lg:pb-20">
            <div className="@container">
              <BugIndex.Search />
            </div>
            <BugIndex.List />
            <Footer />
          </div>
        </BugIndex.Root>
      </main>
    );
  return (
    <Article.Root>
      <Article.Navigation>
        <Article.Back href={BUGS_ROUTE}>Bugs</Article.Back>
      </Article.Navigation>
      <div id="content">
        <BugSource bug={study} />
        <Docs.Title>
          <TitleText text={study.title} />
        </Docs.Title>
        <Docs.Summary>
          <div className="[&_code]:box-decoration-clone [&_code]:wrap-anywhere [&_code]:whitespace-normal">
            <ContentBlocks blocks={[{ kind: "paragraph", text: study.summary }]} />
          </div>
        </Docs.Summary>
        <Docs.Body>
          <Content sections={study.sections} />
        </Docs.Body>
      </div>
      <Footer />
    </Article.Root>
  );
};

export default Page;
