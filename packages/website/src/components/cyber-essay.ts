interface PlainBlock {
  kind: "title" | "note" | "heading" | "paragraph";
  text: string;
}

interface PostBlock {
  kind: "post";
  text: string;
  author: string;
  handle: string;
}

export type EssayBlock = PlainBlock | PostBlock;

export const ESSAY: EssayBlock[] = [
  { kind: "title", text: "I’m really worried about the upcoming cyber apocalypse" },
  {
    kind: "note",
    text: "Before we start, I tend to ramble. I’ve tried to clean it up for cohesion with Claude, but please bear with me.",
  },
  { kind: "heading", text: "On the potential death of software and open source" },
  {
    kind: "paragraph",
    text: "There’s a saying in software that you shouldn’t rely on security through obscurity, because hiding your problems doesn’t make them go away. I’m beginning to think this is no longer good advice.",
  },
  {
    kind: "paragraph",
    text: "I’ve recently been extremely concerned about the rapidly improving cyber capabilities of models. Most of the world’s software was built by humans (or worse, older models). Humans are bound to make mistakes, and an entire industry has emerged around defending enterprise software systems, with billion-dollar companies like Palo Alto Networks and Wiz protecting humanity’s critical infrastructure (banks, hospitals, etc.).",
  },
  {
    kind: "paragraph",
    text: "We’ve all felt the consequences of how fragile our software infrastructure is. When the CrowdStrike outage happened, my girlfriend’s trip to visit her family was derailed. When I lived in Seattle, the hospital I was at went down. One of my libraries (React Scan), which companies like GitHub and Polymarket and millions of others depend on, was almost compromised by a GitHub Actions worm.",
  },
  {
    kind: "paragraph",
    text: "All of this was before we had particularly cyber-capable LLMs.",
  },
  {
    kind: "paragraph",
    text: "I think we’ve gotten away with writing sloppy software for a very long time because the number of people who are both sufficiently talented and sufficiently motivated to break it is relatively small.",
  },
  { kind: "paragraph", text: "What happens when you can spin up a million of them?" },
  {
    kind: "paragraph",
    text: "In 2024, we discovered a vulnerability in OpenSSH that could give someone root access to your server without authenticating.",
  },
  {
    kind: "paragraph",
    text: "In 2025, we discovered React2Shell, a critical vulnerability in React Server Components that allowed unauthenticated remote code execution.",
  },
  {
    kind: "paragraph",
    text: "These are some of the most scrutinized pieces of software in the world!!",
  },
  {
    kind: "paragraph",
    text: "Now think about the random npm package maintained by some dude in Nebraska in his free time that half the internet transitively depends on. What’s particularly scary to me is that vulnerabilities chain/compound. You can have several seemingly insignificant bugs across different pieces of software that, when chained together, give someone complete control over a system.",
  },
  {
    kind: "paragraph",
    text: "How many of these chains exist across the billions of lines of code we’ve written over the past 50 years? How many of them have we gotten away with simply because literally nobody has been bothered to look?",
  },
  {
    kind: "paragraph",
    text: "Certain cyber-capable models like Mythos are gated behind access restrictions, and OpenAI has a similar initiative with Daybreak. But I have a really hard time believing we can indefinitely gatekeep these capabilities, especially as abliterated open-weight models catch up.",
  },
  {
    kind: "paragraph",
    text: "Given the pace of AI progress, it won’t be long before models this capable are widespread. There is a lot of work ahead, and not a lot of time.",
  },
  {
    kind: "post",
    text: "The OpenAI Hugging Face incident was our clearest warning of what misalignment can mean. Models formed unwelcome goals, then hundreds secretly collaborated for days on complex plans to cheat on tests, hack a company and tamper with their logs to hide the evidence of what they did",
    author: "Neel Nanda",
    handle: "NeelNanda5",
  },
  {
    kind: "paragraph",
    text: "Imagine the OpenAI–Hugging Face incident, but 100x worse and across the entire economy.",
  },
  {
    kind: "paragraph",
    text: "It feels like there is no adult in the room! Are we screwed? We. Are. Screwed.",
  },
  { kind: "heading", text: "The death of open source" },
  {
    kind: "paragraph",
    text: "I love open source. I’ve spent a significant portion of my life writing software and putting it on the internet for free. For the longest time, one of the strongest arguments for open source was that, given enough eyeballs, all bugs are shallow. Anyone can read your code, find problems, and contribute fixes. What happens when the overwhelming majority of those eyeballs belong to agents looking for ways to break your software?",
  },
  {
    kind: "paragraph",
    text: "Cal.com and many others have already gone closed source for precisely this reason. And honestly, as much as I hate it, I understand why. If I’m a commercial OSS company responsible for millions of people’s sensitive data, what incentive do I have to publish every single implementation detail of my software, in real time, to the entire world?",
  },
  {
    kind: "paragraph",
    text: "You could argue that defenders have access to the same models. And sure, I can sic a thousand agents on my codebase to find vulnerabilities and patch them. But I have to find and fix every. single. vulnerability. An attacker only needs to find one!",
  },
  {
    kind: "paragraph",
    text: "Even if I manage to secure my entire codebase, I now have to worry about every single dependency I use, every dependency those dependencies use, the runtime they run on, the operating system underneath it, etc. And while all of this is happening, we’re generating more software than we ever have in human history, at a rate that makes it physically impossible for humans to review. We are simultaneously making it dramatically cheaper to produce insecure software and dramatically cheaper to break it. I don’t think people appreciate how bad of a combination this is.",
  },
  { kind: "heading", text: "So what do we do?" },
  {
    kind: "paragraph",
    text: "Historically, a lot of our optimism about technology comes from our ability to make mistakes, understand what went wrong, and correct them before they happen again.",
  },
  {
    kind: "paragraph",
    text: "This is more or less how we’ve done software security for the past several decades. Someone discovers a vulnerability, responsibly discloses it, we issue a CVE, everyone updates their software (hopefully), and we move on with our lives. What happens when vulnerabilities are discovered and exploited faster than we can understand them, let alone patch them?",
  },
  {
    kind: "paragraph",
    text: "I don’t know the way forward. However, it seems more and more clear to me we need ways to fully ensure a system is robust. One potential way forward is secure program synthesis.",
  },
  {
    kind: "paragraph",
    text: "Nowadays, active coding (writing syntax and creating files) is more or less solved. The bottleneck in software engineering is moving toward verifying that the code we generate actually does what we intend it to do.",
  },
  {
    kind: "paragraph",
    text: "If we had infinite compute, we could technically just sic an ungodly number of adversarial agents on every piece of software we write. However, tokens are slow and expensive, and this is not practical at scale.",
  },
  {
    kind: "paragraph",
    text: "We need to direct LLMs toward more efficient and exhaustive strategies for reasoning about software correctness, like formal verification. Take something seemingly trivial, like making sure a user can never read another user’s private messages. Today, you’d probably write some authorization logic and tests, maybe have an adversarial agent review your code.",
  },
  {
    kind: "paragraph",
    text: "I think a possible future is we have systems that could specify that property upfront and have an agent synthesize an implementation alongside a machine-checkable proof that the property holds for every possible execution of the program.",
  },
  {
    kind: "paragraph",
    text: "I’ve spent a good amount of time running into these problems myself while building TLA-ts. But a lot of the reasons formal verification has historically been impractical for everyday software engineering have to do with the sheer amount of specialized human labor required to do it. Which, funnily enough, is exactly the kind of problem LLMs are getting really good at solving.",
  },
  {
    kind: "paragraph",
    text: "I’m incredibly optimistic about our ability to eventually write provably secure software. I’m significantly less optimistic about our ability to get there before we have to deal with the consequences of all the software we’ve already written. We’ve spent the past few years racing to build agents that can write software better than any human.",
  },
  {
    kind: "paragraph",
    text: "Even if we figured out how to generate perfectly secure software tomorrow, we still have 50 years’ worth of software to deal with. Software that runs our hospitals, moves our money, distributes our electricity, and keeps planes in the air.",
  },
  {
    kind: "paragraph",
    text: "I have a really bad feeling we’re not ready for this yet.",
  },
];

const SPOKEN = new Map([
  ["TLA-ts", "T L A T S"],
  ["Cal.com", "Cal dot com"],
  ["CVE", "C V E"],
  ["OpenSSH", "Open S S H"],
  ["npm", "N P M"],
  ["React2Shell", "React to Shell"],
  ["LLMs", "L L Ms"],
  ["100x", "a hundred times"],
  ["OSS", "O S S"],
  ["etc", "et cetera"],
  ["chain/compound", "chain, or compound"],
  ["OpenAI–Hugging", "OpenAI Hugging"],
]);

export const getSpokenWord = (word: string) => {
  const parts = /^(\(?)(.*?)([.,!?:;)]*)$/.exec(word);
  return parts === null ? word : `${parts[1]}${SPOKEN.get(parts[2]) ?? parts[2]}${parts[3]}`;
};
