import { snippets } from "virtual:site-data";
import { Article } from "@/components/article";
import { Code } from "@/components/code";
import { Footer } from "@/components/footer";
import { Intersection } from "@/components/intersection";
import { LiveCheck } from "@/components/live-check";
import { ProjectLinks } from "@/components/project-links";
import { Section } from "@/components/section";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";

const TESTS_TITLE = "Tests check examples";
const STATES_TITLE = "Your program is a bunch of states";
const RULE_TITLE = "Say what must always be true";
const RUN_TITLE = "Let the computer try everything";
const WORDS_TITLE = "The words people use";
const LIMITS_TITLE = "What it doesn’t do";
const TRY_TITLE = "Try it";

const WORDS = [
  { term: "State", meaning: "the values of your variables at one moment." },
  {
    term: "Action",
    meaning: "something that changes the state. In TLA-ts it’s an exported function.",
  },
  { term: "Invariant", meaning: "a rule that must hold in every state." },
  { term: "Trace", meaning: "the steps that lead to a broken rule." },
  {
    term: "Model checking",
    meaning: "trying every state and checking the rules. This is what TLA+ does.",
  },
  {
    term: "Proof",
    meaning:
      "showing the rule holds with logic instead of trying states, so it also covers sizes you could never try. Lean does this. It’s stronger and a lot more work.",
  },
];

const Page = () => (
  <Article.Root>
    <Article.Navigation>
      <Article.Back href="/blog">Blog</Article.Back>
      <Article.Contents>
        <Article.ContentsLink>{TESTS_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{STATES_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{RULE_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{RUN_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{WORDS_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{LIMITS_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{TRY_TITLE}</Article.ContentsLink>
      </Article.Contents>
    </Article.Navigation>
    <div id="content">
      <Article.Title>Formal verification for dummies</Article.Title>
      <Article.Byline
        author="Aiden Bai"
        authorHref="https://aidenybai.com"
        date="2026-12-18"
        readTime={"4 min read"}
      >
        December 18, 2026
      </Article.Byline>
      <Article.Body>
        <Article.Paragraph>
          I’m a TypeScript dev. I make websites. I am not a math person, and for a long time “formal
          verification” sounded like something only really smart math-adjacent people did on
          whiteboards.
        </Article.Paragraph>
        <Article.Paragraph>
          Then I built TLA-ts and had to learn it for real. It turns out the core idea is tiny, and
          nobody had explained it to me in a way that made sense for someone who writes{" "}
          <InlineCode>useState</InlineCode> for a living. So this is the explanation I wish I had.
        </Article.Paragraph>
        <Article.Paragraph isItalic>
          Fair warning, this is a ramble and not a textbook. If you want the real thing, go read{" "}
          <Link href="https://learntla.com">Learn TLA+</Link> by Hillel Wayne.
        </Article.Paragraph>
        <Section.Root>
          <Section.Title>{TESTS_TITLE}</Section.Title>
          <Article.Paragraph>
            You already verify your code. You write a test, and the test says “when I call this with
            2, I get 4.” That’s one example. You write a few more and call it a day.
          </Article.Paragraph>
          <Article.Paragraph>
            The problem is your program can get into way more situations than you wrote examples
            for. The bugs that get me are never in the examples I tested, they’re in some weird
            order of clicks I didn’t think of.
          </Article.Paragraph>
          <Article.Paragraph>
            Formal verification flips it. You stop saying “here are 5 examples that work” and start
            saying “this must always be true,” and a computer checks it in every situation the
            program can get into. That’s honestly the whole idea.
          </Article.Paragraph>
        </Section.Root>
        <Section.Root>
          <Section.Title>{STATES_TITLE}</Section.Title>
          <Article.Paragraph>
            Here’s how I think about it. At any moment your program has some values in its
            variables. That’s a state. Then something happens (a click, a request, a timer) and the
            values change. Now you’re in a different state.
          </Article.Paragraph>
          <Article.Paragraph>Take two traffic lights at an intersection:</Article.Paragraph>
          <Code.Root source={snippets["lights.ts.txt"]}>
            <Code.Content />
          </Code.Root>
          <Article.Paragraph>
            Here it is running. Call the functions and watch where you end up:
          </Article.Paragraph>
          <Intersection />
          <Article.Paragraph>
            There are two variables with two values each, so there are at most four states. Each
            function moves you from one state to another. The four boxes are the states and the
            lines between them are the function calls. That drawing is all a “model” is lol.
          </Article.Paragraph>
          <Article.Paragraph>
            You probably crashed the intersection within two clicks. Hold that thought.
          </Article.Paragraph>
        </Section.Root>
        <Section.Root>
          <Section.Title>{RULE_TITLE}</Section.Title>
          <Article.Paragraph>
            Now the fun part. What should never happen at an intersection? Both lights being green.
            You write that as a normal function that returns true or false:
          </Article.Paragraph>
          <LiveCheck source={snippets["lights-check.ts.txt"]} fileName="lights.ts" />
          <Article.Paragraph>
            Hit the run button. Then switch to the Statechart tab, which is the same drawing as
            above, except the checker made it from the code.
          </Article.Paragraph>
          <Article.Paragraph>
            People call this an invariant, which is a fancy word for “a rule that holds in every
            state.” Notice I didn’t write a test case, and I didn’t say which functions to call or
            in what order. I only said what must be true.
          </Article.Paragraph>
        </Section.Root>
        <Section.Root>
          <Section.Title>{RUN_TITLE}</Section.Title>
          <Article.Paragraph>
            Then you run <InlineCode>npx tla lights.ts</InlineCode>. It starts at the first state,
            calls every function it can, ends up in new states, and keeps going until there’s
            nothing new. At each state it checks the rule. Here’s what comes back (trimmed):
          </Article.Paragraph>
          <Code.Root source={snippets["lights-trace.txt"]}>
            <Code.Content />
          </Code.Root>
          <Article.Paragraph>
            It found it on the first move. North is green, somebody switches east, and now both are
            green. Obvious in hindsight, but I didn’t have to think of it, the checker walked there
            by itself.
          </Article.Paragraph>
          <Article.Paragraph>
            The list of steps it prints is called a trace (or a counterexample). It’s my favorite
            part, because it’s basically a bug report with exact repro steps.
          </Article.Paragraph>
          <Article.Paragraph>
            So you fix it. A light can only go green when the other one is red:
          </Article.Paragraph>
          <LiveCheck source={snippets["lights-fixed.ts.txt"]} fileName="lights.ts" />
          <Article.Paragraph>Now try to crash it yourself:</Article.Paragraph>
          <Intersection isGuarded />
          <Article.Paragraph>
            You can’t, because the box where both lights are green has no way in. Run the checker
            again and it finds no error. That doesn’t mean “the 5 examples passed.” It means it
            visited all 3 states the program can reach, and the rule held in every one.
          </Article.Paragraph>
          <Article.Paragraph>
            With two lights that’s not impressive. With a checkout flow, a retry queue and three
            people clicking at once, it is, because that’s thousands of states and you were never
            going to write those tests.
          </Article.Paragraph>
        </Section.Root>
        <Section.Root>
          <Section.Title>{WORDS_TITLE}</Section.Title>
          <Article.Paragraph>
            That’s everything you need. The rest is vocabulary, and it sounds scarier than it is:
          </Article.Paragraph>
          <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
            {WORDS.map((word) => (
              <Article.Item key={word.term}>
                <strong>{word.term}</strong>: {word.meaning}
              </Article.Item>
            ))}
          </ul>
          <Article.Paragraph>
            TypeScript types are the baby version of all this, by the way. Writing{" "}
            <InlineCode>count: number</InlineCode> is a rule the compiler checks everywhere. Formal
            verification lets you write rules like “the cart total is never negative,” which types
            can’t say.
          </Article.Paragraph>
        </Section.Root>
        <Section.Root>
          <Section.Title>{LIMITS_TITLE}</Section.Title>
          <Article.Paragraph>
            It only checks the rules you wrote. If you forget a rule, or write the wrong one, it’ll
            happily tell you everything is fine.
          </Article.Paragraph>
          <Article.Paragraph>
            It also needs things to be finite. It can’t try every number, so it tries a small range
            of them. The bet is that bugs show up at small sizes (people call this the small scope
            hypothesis), but it is a bet.
          </Article.Paragraph>
          <Article.Paragraph>
            And you still need tests. They check different things, so I use both.
          </Article.Paragraph>
        </Section.Root>
        <Section.Root>
          <Section.Title>{TRY_TITLE}</Section.Title>
          <Article.Paragraph>
            You don’t need to learn TLA+ for any of this! Take a file with a few variables and a few
            functions, write one rule, run <InlineCode>npx tla [file].ts</InlineCode> and see what
            it finds. Or paste the install prompt from the <Link href="/">website</Link> into your
            agent and let it figure it out.
          </Article.Paragraph>
          <Article.Paragraph>
            If you want the longer story of why I built this, read{" "}
            <Link href="/blog">Formally Verified TypeScript</Link>.
          </Article.Paragraph>
          <ProjectLinks />
        </Section.Root>
      </Article.Body>
    </div>
    <Footer />
  </Article.Root>
);

export default Page;
