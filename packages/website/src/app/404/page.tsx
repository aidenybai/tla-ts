import { Footer } from "@/components/footer";
import { Hero } from "@/components/hero";
import { Link } from "@/components/ui/link";

const Page = () => (
  <>
    <main id="content" className="mx-auto max-w-[1600px] px-4 pt-4 sm:px-10 sm:pt-10">
      <Hero.Root>
        <Hero.Title isDancing>404</Hero.Title>
        <Hero.Body>
          <p>
            This page doesn’t exist. <Link href="/">Go home</Link>.
          </p>
          <Hero.Links />
        </Hero.Body>
      </Hero.Root>
      <div className="dot-grid mx-auto my-24 max-w-md text-primary">
        <svg
          aria-hidden
          viewBox="0 0 400 180"
          stroke="currentColor"
          strokeLinejoin="round"
          fill="var(--card)"
        >
          <path
            d="M81 96 135 126 231 72 295 108"
            strokeDasharray="6 4"
            strokeWidth="2"
            fill="none"
          />
          <use href="/maze.svg#robot" x="81" y="96" />
          <use href="/maze.svg#wall" x="335" y="130" />
          <path d="M281 91 297 107M297 91 281 107" strokeWidth="2" />
        </svg>
      </div>
    </main>
    <Footer />
  </>
);

export default Page;
