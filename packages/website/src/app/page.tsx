import { reference } from "virtual:site-data";
import { BenchmarkChart } from "@/components/benchmark-chart";
import { Content } from "@/components/content";
import { Cover } from "@/components/cover";
import { Example } from "@/components/example";
import { Footer } from "@/components/footer";
import { CaseStudies } from "@/components/found-bugs";
import { Hero } from "@/components/hero";
import { Install } from "@/components/install";
import { ManualIndex } from "@/components/manual-index";
import { BlogLink, MazeLink, ProjectLinks } from "@/components/project-links";
import { Questions } from "@/components/questions";
import { Section } from "@/components/section";
import { Test262Chart } from "@/components/test262-chart";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";
import { getTest262Percent, TEST262_RUNS } from "@/lib/test262";

const Page = () => (
  <>
    <main id="content" className="mx-auto max-w-[1600px] px-4 pt-4 text-sm/[1.6] sm:px-10 sm:pt-10">
      <Hero.Root>
        <Hero.Title>TLA-ts</Hero.Title>
        <Hero.Body>
          <p>
            Formally verify TypeScript code with{" "}
            <Link href="https://github.com/tlaplus/tlaplus">TLA+</Link>.
          </p>
          <Hero.Links />
        </Hero.Body>
      </Hero.Root>
      <Cover>
        <Cover.Model />
        <Cover.Maze />
        <Cover.Trace />
        <Cover.Introduction>
          <ProjectLinks />
        </Cover.Introduction>
      </Cover>
      <Hero.Rule>TLA-ts</Hero.Rule>
      <div className="flex flex-col gap-24 pt-12 sm:gap-36 sm:pt-24 lg:gap-44">
        <div className="grid items-center gap-14 lg:grid-cols-3 lg:gap-[5.55vw]">
          <div className="lg:order-last lg:[&_h2]:scroll-mt-60">
            <Section.Root>
              <Section.Title>How it works</Section.Title>
              <ol className="flex list-decimal flex-col gap-2 pl-5 marker:font-pixel marker:text-[11px]">
                <li>
                  Run <InlineCode>npx tla [file].ts</InlineCode>.
                </li>
                <li>TLA-ts converts the file into TLA+ and checks each reachable state.</li>
                <li>If a check fails, TLA-ts shows the steps that caused it.</li>
              </ol>
              <p>
                Try the maze here. Move with the arrow keys or run the checker to see how it finds a
                path to the heart.
              </p>
              <MazeLink />
            </Section.Root>
          </div>
          <div className="min-w-0 lg:col-span-2">
            <Example.Root>
              <Example.Source>
                <Example.Preview />
              </Example.Source>
              <Example.Hint />
              <Example.Tour />
            </Example.Root>
          </div>
        </div>
        <div className="grid gap-16 lg:grid-cols-2 lg:gap-[5.55vw]">
          <Install />
          <Content sections={reference} />
        </div>
        <ManualIndex />
        <div className="grid gap-24 lg:grid-cols-2 lg:gap-[5.55vw]">
          <Section.Root>
            <Section.Title>Case studies</Section.Title>
            <p>TLA-ts found these bugs in TypeScript projects. Select a project to see the fix.</p>
            <CaseStudies />
          </Section.Root>
          <Section.Root>
            <Section.Title>About</Section.Title>
            <p>
              TLA-ts is a research project by <Link href="https://aidenybai.com">Aiden Bai</Link>.
            </p>
            <p>
              TLA-ts translates TypeScript and JavaScript into TLA+. It includes TypeScript ports of
              the{" "}
              <Link href="https://lamport.azurewebsites.net/tla/tools.html">TLC model checker</Link>{" "}
              and the <Link href="https://proofs.tlapl.us">TLA+ proof manager</Link>. The chart
              compares how long TLA-ts and TLC take to check the same models on one worker.
            </p>
            <BenchmarkChart />
            <p>
              TLA-ts passes {getTest262Percent(TEST262_RUNS[TEST262_RUNS.length - 1])} of the tests
              in <Link href="https://github.com/tc39/test262">test262</Link>, the JavaScript
              conformance suite.
            </p>
            <Test262Chart />
            <BlogLink />
          </Section.Root>
        </div>
        <Questions />
      </div>
    </main>
    <Footer />
  </>
);

export default Page;
