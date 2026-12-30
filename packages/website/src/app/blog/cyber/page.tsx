import { Article } from "@/components/article";
import { Footer } from "@/components/footer";
import { Post } from "@/components/post";
import { ProjectLinks } from "@/components/project-links";
import { Section } from "@/components/section";
import { Link } from "@/components/ui/link";

const SOFTWARE_TITLE = "On the potential death of software and open source";
const OPEN_SOURCE_TITLE = "The death of open source";
const NEXT_TITLE = "So what do we do?";

const CHAPTERS = [
  { title: SOFTWARE_TITLE, startsAt: 12.7 },
  { title: OPEN_SOURCE_TITLE, startsAt: 212.3 },
  { title: NEXT_TITLE, startsAt: 314.6 },
];

const SoftwareSection = () => (
  <Section.Root>
    <Section.Title>{SOFTWARE_TITLE}</Section.Title>
    <Article.Paragraph>
      There’s a saying in software that you shouldn’t rely on{" "}
      <Link href="https://en.wikipedia.org/wiki/Security_through_obscurity">
        security through obscurity
      </Link>
      , because hiding your problems doesn’t make them go away. I’m beginning to think this is no
      longer good advice.
    </Article.Paragraph>
    <Article.Paragraph>
      I’ve recently been extremely concerned about the rapidly improving cyber capabilities of
      models. Most of the world’s software was built by humans (or worse, older models). Humans are
      bound to make mistakes, and an entire industry has emerged around defending enterprise
      software systems, with billion-dollar companies like{" "}
      <Link href="https://www.paloaltonetworks.com/">Palo Alto Networks</Link> and{" "}
      <Link href="https://www.wiz.io/">Wiz</Link> protecting humanity’s critical infrastructure
      (banks, hospitals, etc.).
    </Article.Paragraph>
    <Article.Paragraph>
      We’ve all felt the consequences of how fragile our software infrastructure is. When the{" "}
      <Link href="https://en.wikipedia.org/wiki/2024_CrowdStrike-related_IT_outages">
        CrowdStrike outage
      </Link>{" "}
      happened, my girlfriend’s trip to visit her family was derailed. When I lived in Seattle, the
      hospital I was at went down. One of my libraries (
      <Link href="https://github.com/aidenybai/react-scan">React Scan</Link>), which companies like
      GitHub and Polymarket and millions of others depend on, was almost compromised by a{" "}
      <Link href="https://www.aikido.dev/blog/github-actions-incident-shai-hulud-supply-chain-attack">
        GitHub Actions worm
      </Link>
      .
    </Article.Paragraph>
    <Article.Paragraph>
      All of this was before we had particularly cyber-capable LLMs.
    </Article.Paragraph>
    <Article.Paragraph>
      I think we’ve gotten away with writing sloppy software for a very long time because the number
      of people who are both sufficiently talented and sufficiently motivated to break it is
      relatively small.
    </Article.Paragraph>
    <Article.Paragraph>What happens when you can spin up a million of them?</Article.Paragraph>
    <Article.Paragraph>
      In 2024, we discovered{" "}
      <Link href="https://blog.qualys.com/vulnerabilities-threat-research/2024/07/01/regresshion-remote-unauthenticated-code-execution-vulnerability-in-openssh-server">
        a vulnerability in OpenSSH
      </Link>{" "}
      that could give someone root access to your server without authenticating.
    </Article.Paragraph>
    <Article.Paragraph>
      In 2025, we discovered{" "}
      <Link href="https://react.dev/blog/2025/12/03/critical-security-vulnerability-in-react-server-components">
        React2Shell
      </Link>
      , a critical vulnerability in React Server Components that allowed unauthenticated remote code
      execution.
    </Article.Paragraph>
    <Article.Paragraph>
      These are some of the most scrutinized pieces of software in the world!!
    </Article.Paragraph>
    <Article.Paragraph>
      Now think about the{" "}
      <Link href="https://xkcd.com/2347/">
        random npm package maintained by some dude in Nebraska
      </Link>{" "}
      in his free time that half the internet transitively depends on. What’s particularly scary to
      me is that vulnerabilities chain/compound. You can have several seemingly insignificant bugs
      across different pieces of software that, when chained together, give someone complete control
      over a system.
    </Article.Paragraph>
    <Article.Paragraph>
      How many of these chains exist across the billions of lines of code we’ve written over the
      past 50 years? How many of them have we gotten away with simply because literally nobody has
      been bothered to look?
    </Article.Paragraph>
    <Article.Paragraph>
      Certain cyber-capable models like{" "}
      <Link href="https://www.anthropic.com/research/mythos-preview">Mythos</Link> are{" "}
      <Link href="https://www.anthropic.com/glasswing">gated behind access restrictions</Link>, and
      OpenAI has a similar initiative with <Link href="https://openai.com/daybreak/">Daybreak</Link>
      . But I have a really hard time believing we can indefinitely gatekeep these capabilities,
      especially as{" "}
      <Link href="https://huggingface.co/blog/mlabonne/abliteration">abliterated</Link> open-weight
      models catch up.
    </Article.Paragraph>
    <Article.Paragraph>
      Given the pace of AI progress,{" "}
      <Link href="https://x.com/AnthropicAI/status/2041578407238996109">
        it won’t be long before models this capable are widespread
      </Link>
      . There is a lot of work ahead, and not a lot of time.
    </Article.Paragraph>
    <Post.Root
      status="2134011626043183533"
      author="Neel Nanda"
      handle="NeelNanda5"
      account="person"
      date="2026-12-18"
    >
      <p>
        The OpenAI Hugging Face incident was our clearest warning of what misalignment can mean.
        Models formed unwelcome goals, then hundreds secretly collaborated for days on complex plans
        to cheat on tests, hack a company and tamper with their logs to hide the evidence of what
        they did
      </p>
    </Post.Root>
    <Article.Paragraph>
      Imagine the{" "}
      <Link href="https://cdn.openai.com/pdf/67869394-cb91-4c12-888c-5cbd85c7814c/OpenAI-Hugging-Face%20Incident-Technical-Report.pdf">
        OpenAI–Hugging Face incident
      </Link>
      , but 100x worse and across the entire economy.
    </Article.Paragraph>
    <Article.Paragraph>
      It feels like there is no adult in the room! Are we screwed? We. Are. Screwed.
    </Article.Paragraph>
  </Section.Root>
);

const OpenSourceSection = () => (
  <Section.Root>
    <Section.Title>{OPEN_SOURCE_TITLE}</Section.Title>
    <Article.Paragraph>
      I love open source. I’ve spent a significant portion of my life{" "}
      <Link href="https://github.com/aidenybai">
        writing software and putting it on the internet for free
      </Link>
      . For the longest time, one of the strongest arguments for open source was that,{" "}
      <Link href="https://en.wikipedia.org/wiki/Linus%27s_law">
        given enough eyeballs, all bugs are shallow
      </Link>
      . Anyone can read your code, find problems, and contribute fixes. What happens when the
      overwhelming majority of those eyeballs belong to agents looking for ways to break your
      software?
    </Article.Paragraph>
    <Article.Paragraph>
      <Link href="https://cal.com/blog/cal-com-goes-closed-source-why">Cal.com</Link> and many
      others have already gone closed source for precisely this reason. And honestly, as much as I
      hate it, I understand why. If I’m a commercial OSS company responsible for millions of
      people’s sensitive data, what incentive do I have to publish every single implementation
      detail of my software, in real time, to the entire world?
    </Article.Paragraph>
    <Article.Paragraph>
      You could argue that defenders have access to the same models. And sure, I can sic a thousand
      agents on my codebase to find vulnerabilities and patch them. But I have to find and fix
      every. single. vulnerability. An attacker only needs to find one!
    </Article.Paragraph>
    <Article.Paragraph>
      Even if I manage to secure my entire codebase, I now have to worry about every single
      dependency I use, every dependency those dependencies use, the runtime they run on, the
      operating system underneath it, etc. And while all of this is happening, we’re generating more
      software than we ever have in human history, at a rate that makes it physically impossible for
      humans to review. We are simultaneously making it dramatically cheaper to produce insecure
      software and dramatically cheaper to break it. I don’t think people appreciate how bad of a
      combination this is.
    </Article.Paragraph>
  </Section.Root>
);

const NextSection = () => (
  <Section.Root>
    <Section.Title>{NEXT_TITLE}</Section.Title>
    <Article.Paragraph>
      Historically, a lot of our optimism about technology comes from our ability to make mistakes,
      understand what went wrong, and correct them before they happen again.
    </Article.Paragraph>
    <Article.Paragraph>
      This is more or less how we’ve done software security for the past several decades. Someone
      discovers a vulnerability,{" "}
      <Link href="https://en.wikipedia.org/wiki/Coordinated_vulnerability_disclosure">
        responsibly discloses
      </Link>{" "}
      it, we issue a <Link href="https://www.cve.org/">CVE</Link>, everyone updates their software
      (hopefully), and we move on with our lives. What happens when vulnerabilities are discovered
      and exploited faster than we can understand them, let alone patch them?
    </Article.Paragraph>
    <Article.Paragraph>
      I don’t know the way forward. However, it seems more and more clear to me we need ways to
      fully ensure a system is robust. One potential way forward is secure program synthesis.
    </Article.Paragraph>
    <Article.Paragraph>
      Nowadays, active coding (writing syntax and creating files) is more or less solved. The
      bottleneck in software engineering is moving toward verifying that the code we generate
      actually does what we intend it to do.
    </Article.Paragraph>
    <Article.Paragraph>
      If we had infinite compute, we could technically just sic an ungodly number of adversarial
      agents on every piece of software we write. However, tokens are slow and expensive, and this
      is not practical at scale.
    </Article.Paragraph>
    <Article.Paragraph>
      We need to direct LLMs toward more efficient and exhaustive strategies for reasoning about
      software correctness, like{" "}
      <Link href="https://en.wikipedia.org/wiki/Formal_verification">formal verification</Link>.
      Take something seemingly trivial, like making sure a user can never read another user’s
      private messages. Today, you’d probably write some authorization logic and tests, maybe have
      an adversarial agent review your code.
    </Article.Paragraph>
    <Article.Paragraph>
      I think a possible future is we have systems that could specify that property upfront and have
      an agent synthesize an implementation alongside a machine-checkable proof that the property
      holds for every possible execution of the program.
    </Article.Paragraph>
    <Article.Paragraph>
      I’ve spent a good amount of time running into these problems myself while building{" "}
      <Link href="/">TLA-ts</Link>. But a lot of the reasons formal verification has historically
      been impractical for everyday software engineering have to do with the sheer amount of
      specialized human labor required to do it. Which, funnily enough, is exactly the kind of
      problem LLMs are getting really good at solving.
    </Article.Paragraph>
    <Article.Paragraph>
      I’m incredibly optimistic about our ability to eventually write provably secure software. I’m
      significantly less optimistic about our ability to get there before we have to deal with the
      consequences of all the software we’ve already written. We’ve spent the past few years racing
      to build agents that can write software better than any human.
    </Article.Paragraph>
    <Article.Paragraph>
      Even if we figured out how to generate perfectly secure software tomorrow, we still have 50
      years’ worth of software to deal with. Software that runs our hospitals, moves our money,
      distributes our electricity, and keeps planes in the air.
    </Article.Paragraph>
    <Article.Paragraph>I have a really bad feeling we’re not ready for this yet.</Article.Paragraph>
    <ProjectLinks />
  </Section.Root>
);

const Page = () => (
  <Article.Root>
    <Article.Navigation>
      <Article.Back href="/">Home</Article.Back>
      <Article.Contents>
        <Article.ContentsLink>{SOFTWARE_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{OPEN_SOURCE_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{NEXT_TITLE}</Article.ContentsLink>
      </Article.Contents>
    </Article.Navigation>
    <div id="content">
      <Article.Title>I’m really worried about the upcoming cyber apocalypse</Article.Title>
      <Article.Byline
        author="Aiden Bai"
        authorHref="https://aidenybai.com"
        date="2026-12-19"
        readTime={"6 min read"}
      >
        December 19, 2026
      </Article.Byline>
      <Article.Listen src="/cyber.mp3" duration={483} chapters={CHAPTERS} />
      <Article.Body>
        <Article.Paragraph isItalic>
          Before we start, I tend to ramble. I’ve tried to clean it up for cohesion with Claude, but
          please bear with me.
        </Article.Paragraph>
        <SoftwareSection />
        <OpenSourceSection />
        <NextSection />
      </Article.Body>
    </div>
    <Footer />
  </Article.Root>
);

export default Page;
