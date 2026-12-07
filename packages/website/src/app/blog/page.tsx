import { Article } from "@/components/article";
import { Footer } from "@/components/footer";
import { Link } from "@/components/ui/link";
import { POSTS } from "@/lib/posts";

const Page = () => (
  <Article.Root>
    <Article.Navigation>
      <Article.Home />
    </Article.Navigation>
    <Article.Title>Blog</Article.Title>
    <Article.Body>
      <ul className="flex flex-col gap-8">
        {POSTS.map((post) => (
          <li key={post.href} className="flex flex-col gap-1">
            <Link href={post.href}>{post.title}</Link>
            <p className="text-pretty">{post.description}</p>
            <time dateTime={post.date} className="text-sm text-faint">
              {post.dateLabel}
            </time>
          </li>
        ))}
      </ul>
    </Article.Body>
    <Footer />
  </Article.Root>
);

export default Page;
