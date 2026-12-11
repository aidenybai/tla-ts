import type { ReactNode } from "react";
import { Link } from "@/components/ui/link";

interface PostProps {
  href: string;
  author: string;
  date: string;
  dateLabel: string;
  children: ReactNode;
}

const PostSource = (props: PostProps) => (
  <>
    <blockquote cite={props.href} className="flex flex-col gap-2 text-pretty">
      {props.children}
    </blockquote>
    <figcaption className="text-faint">
      <Link href={props.href}>{props.author} on X</Link>
      {" · "}
      <time dateTime={props.date}>{props.dateLabel}</time>
    </figcaption>
  </>
);

const PostRoot = (props: PostProps) => (
  <figure className="flex flex-col gap-3 rounded-[14px] bg-card px-4 py-3.5 text-sm text-foreground shadow-raised">
    <PostSource {...props} />
  </figure>
);

const PostQuote = (props: PostProps) => (
  <figure className="flex flex-col gap-2 border-l-2 pl-4 text-muted-foreground">
    <PostSource {...props} />
  </figure>
);

export const Post = {
  Root: PostRoot,
  Quote: PostQuote,
};
