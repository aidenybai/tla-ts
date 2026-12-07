import { Article } from "@/components/article";
import { Footer } from "@/components/footer";
import { POSTS } from "@/lib/posts";

const DAY_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const getYear = (date: string) => date.slice(0, 4);

const Page = () => (
  <Article.Root>
    <Article.Navigation>
      <Article.Home />
    </Article.Navigation>
    <h1 className="text-lg font-medium text-foreground">Blog</h1>
    <ul className="mt-6 flex flex-col">
      {POSTS.map((post, index) => (
        <li key={post.href} className="flex items-baseline">
          <span className="w-14 shrink-0 text-sm text-faint tabular-nums">
            {getYear(post.date) === getYear(POSTS[index - 1]?.date ?? "") ? "" : getYear(post.date)}
          </span>
          <a
            href={post.href}
            className="flex min-w-0 flex-1 items-baseline justify-between gap-4 rounded-xs py-2.5 text-foreground outline-none transition-opacity duration-150 ease-out hover:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-faint"
          >
            <span className="text-pretty">{post.title}</span>
            <time dateTime={post.date} className="shrink-0 text-sm text-faint tabular-nums">
              {DAY_FORMAT.format(new Date(post.date))}
            </time>
          </a>
        </li>
      ))}
    </ul>
    <Footer />
  </Article.Root>
);

export default Page;
