import { chapters } from "virtual:book";
import NotFound from "@/app/404/page";
import { Book } from "@/components/book";
import { Content, ContentBlocks } from "@/components/content";
import { Footer } from "@/components/footer";
import { BOOK_SLUGS, getBookSlug } from "@/lib/book";
import type { PageProps } from "@/router";

const TITLES = Object.fromEntries(BOOK_SLUGS.map((slug) => [slug, chapters[slug].title]));

const Page = (props: PageProps) => {
  const slug = getBookSlug(props.route);
  if (!(slug in chapters)) return <NotFound />;
  const chapter = chapters[slug];
  return (
    <Book.Root>
      <Book.Pages slug={slug} titles={TITLES} />
      <div id="content">
        <Book.Title>{chapter.title}</Book.Title>
        <Book.Summary>
          <ContentBlocks blocks={[{ kind: "paragraph", text: chapter.summary }]} />
        </Book.Summary>
        <Book.Body>
          <ContentBlocks blocks={chapter.blocks} />
          <Content sections={chapter.sections} />
        </Book.Body>
        <Book.Turn slug={slug} titles={TITLES} />
      </div>
      <Footer />
    </Book.Root>
  );
};

export default Page;
