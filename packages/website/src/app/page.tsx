import { lazy, Suspense, useRef, useState } from "react";
import { BenchmarkChart } from "@/components/benchmark-chart";
import { Example } from "@/components/example";
import { Hero } from "@/components/hero";
import { Install } from "@/components/install";
import { ScrollFade } from "@/components/scroll-fade";
import { Section } from "@/components/section";
import {
  BlogLink,
  BugsLink,
  DocsLink,
  ExamplesLink,
  ProjectLinks,
} from "@/components/project-links";
import { Content } from "@/components/content";
import { DocsIndex } from "@/components/docs-index";
import { Footer } from "@/components/footer";
import { BugMapFrame } from "@/components/found-bugs";
import { Spinner } from "@/components/ui/spinner";
import { useInView } from "@/hooks/use-in-view";
import { Test262Chart } from "@/components/test262-chart";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";
import { bugsHead, reference } from "virtual:site-data";
import { getTest262Percent, TEST262_RUNS } from "@/lib/test262";

const BugMap = lazy(() =>
  import("@/components/bug-map").then((loaded) => ({ default: loaded.BugMap })),
);

const HomeBugMap = () => {
  const frame = useRef<HTMLElement>(null);
  const shouldLoad = useInView(frame, { amount: 0, isOnce: true });
  const [isRotating, setIsRotating] = useState(true);
  return (
    <BugMapFrame ref={frame}>
      {shouldLoad && (
        <Suspense fallback={<Spinner className="m-auto size-5 text-faint" />}>
          <BugMap isRotating={isRotating} setIsRotating={setIsRotating} />
        </Suspense>
      )}
    </BugMapFrame>
  );
};

const Page = () => (
  <div className="mx-auto max-w-[644px] px-6 py-16 text-prose sm:py-28">
    <ScrollFade />
    <main id="content">
      <Hero.Root>
        <Hero.Title>TLA-ts</Hero.Title>
        <Hero.Body>
          <p>
            Formally verify TypeScript code with{" "}
            <Link href="https://github.com/tlaplus/tlaplus">TLA+</Link>.
          </p>
          <ProjectLinks />
        </Hero.Body>
      </Hero.Root>
      <div className="mt-20 flex flex-col gap-20">
        <Section.Root>
          <Section.Title>How it works</Section.Title>
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
            <li>
              Run <InlineCode>npx tla [file].ts</InlineCode>
            </li>
            <li>TLA-ts converts it into TLA+ and formally checks every state</li>
            <li>Get any violations, with the steps that caused them</li>
          </ol>
          <p className="text-pretty">Here&rsquo;s a TypeScript maze game example:</p>
          <Example.Root>
            <Example.Source>
              <Example.Preview />
            </Example.Source>
            <Example.Hint />
            <Example.Tour />
          </Example.Root>
          <ExamplesLink />
        </Section.Root>
        <Install />
        <Section.Root>
          <div className="relative z-10 flex flex-col gap-4">
            <Section.Title>{bugsHead.title}</Section.Title>
            <p className="text-pretty">{bugsHead.summary}</p>
          </div>
          <HomeBugMap />
          <BugsLink />
        </Section.Root>
        <Content sections={reference} />
        <Section.Root>
          <Section.Title>Docs</Section.Title>
          <DocsIndex />
          <DocsLink />
        </Section.Root>
        <Section.Root>
          <Section.Title>About</Section.Title>
          <p className="text-pretty">
            TLA-ts is a research project by <Link href="https://aidenybai.com">Aiden Bai</Link>.
          </p>
          <p className="text-pretty">
            Under the hood, TLA-ts is a transpiler that turns TypeScript/JavaScript into TLA+, and
            uses a 1:1 reimplementation of{" "}
            <Link href="https://lamport.azurewebsites.net/tla/tools.html">TLC</Link>/
            <Link href="https://proofs.tlapl.us">TLAPM</Link> in TypeScript that runs 2× faster.
          </p>
          <BenchmarkChart />
          <p className="text-pretty">
            TLA-ts currently maintains {getTest262Percent(TEST262_RUNS[TEST262_RUNS.length - 1])}{" "}
            conformance with <Link href="https://github.com/tc39/test262">test262</Link>.
          </p>
          <Test262Chart />
          <BlogLink />
        </Section.Root>
      </div>
    </main>
    <Footer />
  </div>
);

export default Page;
