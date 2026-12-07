export interface Post {
  href: string;
  title: string;
  date: string;
  dateLabel: string;
}

export const FIRST_POST: Post = {
  href: "/blog/1",
  title: "Formally Verified TypeScript",
  date: "2026-12-06",
  dateLabel: "December 6, 2026",
};

export const PRIMER_POST: Post = {
  href: "/blog/primer",
  title: "A Formal Verification Primer",
  date: "2026-12-07",
  dateLabel: "December 7, 2026",
};

export const POSTS = [PRIMER_POST, FIRST_POST];
