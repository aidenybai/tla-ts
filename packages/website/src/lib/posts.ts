export interface Post {
  href: string;
  title: string;
  description: string;
  date: string;
  dateLabel: string;
}

export const FIRST_POST: Post = {
  href: "/blog/1",
  title: "Formally Verified TypeScript",
  description: "Why I built TLA-ts to formally verify TypeScript with TLA+.",
  date: "2026-12-06",
  dateLabel: "December 6, 2026",
};

export const PRIMER_POST: Post = {
  href: "/blog/primer",
  title: "A Formal Verification Primer",
  description: "What formal verification is, and how types, TLA+ and Lean each check a program.",
  date: "2026-12-07",
  dateLabel: "December 7, 2026",
};

export const POSTS = [PRIMER_POST, FIRST_POST];
