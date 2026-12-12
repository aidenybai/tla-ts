import { ThemeMenu } from "./theme-menu";
import { Link } from "@/components/ui/link";

export const Footer = () => (
  <footer className="mt-28 text-center font-pixel text-[11px]/5 uppercase sm:mt-48">
    <div className="flex flex-col items-center gap-4 px-4 pb-16">
      <a href="/" className="text-primary hover:underline">
        | TLA-ts |
      </a>
      <p>
        Formally verify TypeScript code with TLA+.
        <br />
        A project by <Link href="https://aidenybai.com">Aiden Bai</Link>
      </p>
      <nav
        aria-label="Footer"
        className="flex flex-wrap justify-center gap-x-4 pointer-coarse:[&_a]:py-2"
      >
        <Link href="/docs">Docs</Link>
        <Link href="/playground">Playground</Link>
        <Link href="/blog">Blog</Link>
        <Link href="https://github.com/aidenybai/tla-ts">GitHub</Link>
      </nav>
      <ThemeMenu />
    </div>
    <div aria-hidden className="h-12 bg-faint/50 [mask-image:url(/dither.svg)]" />
  </footer>
);
