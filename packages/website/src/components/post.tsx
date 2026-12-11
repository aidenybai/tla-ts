import { IconBarChart, IconBookmark, IconComment, IconHeart, IconRepeat } from "@pierre/icons";
import type { ReactNode } from "react";
import { cn } from "cn";

const VERIFIED_PATH =
  "M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.882-1.687-.47-.445-1.053-.75-1.687-.882-.633-.13-1.29-.083-1.897.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568s-.969.854-1.24 1.44c-.608-.223-1.267-.272-1.902-.14-.635.13-1.22.436-1.69.882-.445.47-.749 1.055-.878 1.688-.13.633-.08 1.29.144 1.896-.587.274-1.087.705-1.443 1.245-.356.54-.555 1.17-.574 1.817.02.647.218 1.276.574 1.817.356.54.856.972 1.443 1.245-.224.606-.274 1.263-.144 1.896.13.634.433 1.218.877 1.688.47.443 1.054.747 1.687.878.633.132 1.29.084 1.897-.136.274.586.705 1.084 1.246 1.439.54.354 1.17.551 1.816.569.647-.016 1.276-.213 1.817-.567s.972-.854 1.245-1.44c.604.239 1.266.296 1.903.164.636-.132 1.22-.447 1.68-.907.46-.46.776-1.044.908-1.681s.075-1.299-.165-1.903c.586-.274 1.084-.705 1.439-1.246.354-.54.551-1.17.569-1.816zM9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z";

interface PostProps {
  href: string;
  author: string;
  handle: string;
  avatar: string;
  account: "person" | "business";
  date: string;
  dateLabel: string;
  children: ReactNode;
}

interface PostRootProps extends PostProps {
  replies: number;
  reposts: number;
  likes: number;
  bookmarks: number;
  views: number;
}

const COUNT_FORMAT = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
  roundingMode: "trunc",
});

interface PostAuthorProps {
  post: PostProps;
  className: string;
}

const PostAuthor = (props: PostAuthorProps) => (
  <span className="flex min-w-0 items-center gap-0.5">
    <a
      href={`https://x.com/${props.post.handle}`}
      className={cn(
        "pointer-events-auto truncate rounded-xs font-medium text-foreground underline-offset-2 hover:underline",
        props.className,
      )}
    >
      {props.post.author}
    </a>
    <svg
      viewBox="0 0 22 22"
      role="img"
      aria-label="Verified account"
      className={cn(
        "size-[1.125rem] shrink-0",
        props.post.account === "business" ? "fill-post-business" : "fill-post-verified",
      )}
    >
      <path d={VERIFIED_PATH} />
    </svg>
  </span>
);

const PostRoot = (props: PostRootProps) => (
  <figure className="relative isolate flex flex-col rounded-[14px] bg-card p-4 text-[0.9375rem]/6 text-prose shadow-raised">
    <a
      href={props.href}
      aria-label={`Read ${props.author}’s post on X`}
      className="absolute inset-0 rounded-[14px]"
    />
    <figcaption className="pointer-events-none relative z-10 flex items-center gap-2.5">
      <img
        src={props.avatar}
        alt=""
        width={36}
        height={36}
        className="size-9 shrink-0 rounded-full"
      />
      <span className="flex min-w-0 flex-col">
        <PostAuthor post={props} className="text-[0.9375rem]/5" />
        <span className="text-sm/5 text-faint">
          @{props.handle}
          {" · "}
          <time dateTime={props.date}>{props.dateLabel}</time>
        </span>
      </span>
    </figcaption>
    <blockquote
      cite={props.href}
      className="pointer-events-none relative z-10 mt-2.5 flex flex-col gap-2 text-pretty *:data-post-quote:pointer-events-auto"
    >
      {props.children}
    </blockquote>
    <p className="pointer-events-none relative z-10 mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t pt-3 text-sm text-faint tabular-nums">
      <span className="flex items-center gap-1.5">
        <IconComment aria-hidden className="size-4" />
        {COUNT_FORMAT.format(props.replies)}
        <span className="sr-only"> replies</span>
      </span>
      <span className="flex items-center gap-1.5">
        <IconRepeat aria-hidden className="size-4" />
        {COUNT_FORMAT.format(props.reposts)}
        <span className="sr-only"> reposts</span>
      </span>
      <span className="flex items-center gap-1.5">
        <IconHeart aria-hidden className="size-4" />
        {COUNT_FORMAT.format(props.likes)}
        <span className="sr-only"> likes</span>
      </span>
      <span className="flex items-center gap-1.5">
        <IconBookmark aria-hidden className="size-4" />
        {COUNT_FORMAT.format(props.bookmarks)}
        <span className="sr-only"> bookmarks</span>
      </span>
      <span className="flex items-center gap-1.5">
        <IconBarChart aria-hidden className="size-4" />
        {COUNT_FORMAT.format(props.views)}
        <span className="sr-only"> views</span>
      </span>
    </p>
  </figure>
);

const PostQuote = (props: PostProps) => (
  <figure
    data-post-quote
    className="relative isolate mt-1 flex flex-col gap-1 rounded-[10px] border bg-background p-3"
  >
    <a
      href={props.href}
      aria-label={`Read ${props.author}’s quoted post on X`}
      className="absolute inset-0 rounded-[10px]"
    />
    <figcaption className="pointer-events-none relative z-10 flex items-center gap-1.5">
      <img
        src={props.avatar}
        alt=""
        width={20}
        height={20}
        className={cn(
          "size-5 shrink-0",
          props.account === "business" ? "rounded-sm" : "rounded-full",
        )}
      />
      <PostAuthor post={props} className="text-sm/6" />
      <time dateTime={props.date} className="ms-1 text-sm text-faint">
        {props.dateLabel}
      </time>
    </figcaption>
    <blockquote
      cite={props.href}
      className="pointer-events-none relative z-10 flex flex-col gap-2 text-sm text-pretty"
    >
      {props.children}
    </blockquote>
  </figure>
);

export const Post = {
  Root: PostRoot,
  Quote: PostQuote,
};
