import { ThemeMenu } from "./theme-menu";
import { Link } from "@/components/ui/link";

export const Footer = () => (
  <footer className="mt-24 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t pt-6 pointer-coarse:[&_a]:py-3.5">
    <p className="text-sm text-muted-foreground">
      Made by <Link href="https://aidenybai.com">Aiden Bai</Link>
    </p>
    <div className="flex flex-wrap items-center gap-3 [&_button]:min-w-0 [&_button]:size-[28px] pointer-coarse:[&_button]:size-[44px] [&_svg]:size-[16px]">
      <span className="text-sm">
        <Link href="/docs">Docs</Link>
      </span>
      <span className="text-sm">
        <Link href="https://github.com/aidenybai/tla-ts">GitHub</Link>
      </span>
      <ThemeMenu />
    </div>
  </footer>
);
