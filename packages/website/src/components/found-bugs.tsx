import { cn } from "cn";
import { npmBugs } from "virtual:site-data";
import { ContentBlocks } from "@/components/content";
import { BugsLink } from "@/components/project-links";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";
import { Table } from "@/components/ui/table";
import { BUGS_ROUTE } from "@/router";

interface Logo {
  viewBox: string;
  path: string;
}

interface LogoProps {
  logo: Logo;
  className: string;
}

const PULL_REQUESTS = [
  {
    project: "t3code",
    slug: "t3code",
    url: "https://github.com/aidenybai/t3code/pull/1",
    logo: {
      viewBox: "15.5309 37 94.3941 56.96",
      path: "M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509ZM86.7253 93.96C82.832 93.96 78.9653 93.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.0853 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.752 69.6133 90.0853 69 86.4053 69H80.4853V60.44L96.0853 42.76L97.5253 47.4H68.1653V37H107.365V45.4L91.8453 63.08L85.2853 59.32H89.0453C95.9253 59.32 101.125 60.8667 104.645 63.96C108.165 67.0533 109.925 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 99.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z",
    },
    additions: 26,
    deletions: 6,
    summary: (
      <>
        Live command output counted <InlineCode>\t</InlineCode> as one column, so later cursor edits
        overwrote the wrong text.
      </>
    ),
  },
  {
    project: "Effect",
    slug: "effect",
    url: "https://github.com/aidenybai/effect/pull/1",
    logo: {
      viewBox: "0 0 24 24",
      path: "M11.846.007a.8.8 0 0 0-.312.103L.454 6.346a.8.8 0 0 0-.397.855.8.8 0 0 0 .408.78L3.99 9.976 1.033 11.64a.76.76 0 0 0-.374.838c-.033.265.07.541.378.715l10.546 5.967a.8.8 0 0 0 .61.073.8.8 0 0 0 .27-.094l10.548-5.968c.31-.175.412-.454.376-.72a.76.76 0 0 0-.383-.79l-3.01-1.693 3.554-2.012a.8.8 0 0 0 .399-.836.8.8 0 0 0-.412-.753L12.455.13a.8.8 0 0 0-.28-.097.8.8 0 0 0-.227-.033m6.482 10.853 2.78 1.566-9.205 5.21-9.21-5.213 2.76-1.554 5.99 3.387a.83.83 0 0 0 .638.076.8.8 0 0 0 .285-.098zm3.572 6.03a.75.75 0 0 0-.35.098l-9.67 5.47-9.635-5.45a.75.75 0 0 0-1.01.267.717.717 0 0 0 .27.99l9.976 5.644a.75.75 0 0 0 .372.098c.079 0 .294-.026.46-.117l9.978-5.645a.716.716 0 0 0 .27-.99.75.75 0 0 0-.661-.364",
    },
    additions: 42,
    deletions: 1,
    summary: (
      <>
        <InlineCode>Number.round(2.5, 308)</InlineCode> returned <InlineCode>Infinity</InlineCode>,
        because an intermediate multiplier overflowed.
      </>
    ),
  },
  {
    project: "SolidJS",
    slug: "solid",
    url: "https://github.com/aidenybai/solid/pull/1",
    logo: {
      viewBox: "0 0 24 24",
      path: "M11.558.788A9.082 9.082 0 0 0 9.776.99l-.453.15c-.906.303-1.656.755-2.1 1.348l-.301.452-2.035 3.528c.426-.387.974-.698 1.643-.894h.001l.613-.154h.001a8.82 8.82 0 0 1 1.777-.206c2.916-.053 6.033 1.148 8.423 2.36 2.317 1.175 3.888 2.32 3.987 2.39L24 5.518c-.082-.06-1.66-1.21-3.991-2.386-2.393-1.206-5.521-2.396-8.45-2.343zM8.924 5.366a8.634 8.634 0 0 0-1.745.203l-.606.151c-1.278.376-2.095 1.16-2.43 2.108-.334.948-.188 2.065.487 3.116.33.43.747.813 1.216 1.147L12.328 10h.001a6.943 6.943 0 0 1 6.013 1.013l2.844-.963c-.17-.124-1.663-1.2-3.91-2.34-2.379-1.206-5.479-2.396-8.352-2.344zm5.435 4.497a6.791 6.791 0 0 0-1.984.283L2.94 13.189 0 18.334l9.276-2.992a6.945 6.945 0 0 1 7.408 2.314v.001c.695.903.89 1.906.66 2.808l2.572-4.63c.595-1.041.45-2.225-.302-3.429a6.792 6.792 0 0 0-5.255-2.543zm-3.031 5.341a6.787 6.787 0 0 0-2.006.283L.008 18.492c.175.131 2.02 1.498 4.687 2.768 2.797 1.332 6.37 2.467 9.468 1.712l.454-.152h.002c1.278-.376 2.134-1.162 2.487-2.09.353-.93.207-2.004-.541-2.978a6.791 6.791 0 0 0-5.237-2.548z",
    },
    additions: 88,
    deletions: 22,
    summary: (
      <>
        Two pending <InlineCode>next()</InlineCode> calls on a <InlineCode>from()</InlineCode>{" "}
        iterator left the first promise hanging after the source closed.
      </>
    ),
  },
  {
    project: "Ink",
    slug: "ink",
    url: "https://github.com/aidenybai/ink/pull/1",
    logo: {
      viewBox: "0 0 66 35",
      path: "M0 0h6v35H0zM12 0h6v35h-6zM18 0h3v14h-3zM21 7h3v14h-3zM24 14h3v14h-3zM27 21h3v14h-3zM30 28h3v7h-3zM33 0h6v35h-6zM45 0h6v35h-6zM51 14h6v7h-6zM57 7h3v21h-3zM60 0h3v14h-3zM60 21h3v14h-3zM63 0h3v7h-3zM63 28h3v7h-3z",
    },
    additions: 53,
    deletions: 18,
    summary: (
      <>
        A <InlineCode>Transform</InlineCode> inside a horizontally clipped box could write over its
        container&rsquo;s border.
      </>
    ),
  },
  {
    project: "TypeScript",
    slug: "typescript",
    url: "https://github.com/aidenybai/TypeScript/pull/1",
    logo: {
      viewBox: "0 0 24 24",
      path: "M1.125 0C.502 0 0 .502 0 1.125v21.75C0 23.498.502 24 1.125 24h21.75c.623 0 1.125-.502 1.125-1.125V1.125C24 .502 23.498 0 22.875 0zm17.363 9.75c.612 0 1.154.037 1.627.111a6.38 6.38 0 0 1 1.306.34v2.458a3.95 3.95 0 0 0-.643-.361 5.093 5.093 0 0 0-.717-.26 5.453 5.453 0 0 0-1.426-.2c-.3 0-.573.028-.819.086a2.1 2.1 0 0 0-.623.242c-.17.104-.3.229-.393.374a.888.888 0 0 0-.14.49c0 .196.053.373.156.529.104.156.252.304.443.444s.423.276.696.41c.273.135.582.274.926.416.47.197.892.407 1.266.628.374.222.695.473.963.753.268.279.472.598.614.957.142.359.214.776.214 1.253 0 .657-.125 1.21-.373 1.656a3.033 3.033 0 0 1-1.012 1.085 4.38 4.38 0 0 1-1.487.596c-.566.12-1.163.18-1.79.18a9.916 9.916 0 0 1-1.84-.164 5.544 5.544 0 0 1-1.512-.493v-2.63a5.033 5.033 0 0 0 3.237 1.2c.333 0 .624-.03.872-.09.249-.06.456-.144.623-.25.166-.108.29-.234.373-.38a1.023 1.023 0 0 0-.074-1.089 2.12 2.12 0 0 0-.537-.5 5.597 5.597 0 0 0-.807-.444 27.72 27.72 0 0 0-1.007-.436c-.918-.383-1.602-.852-2.053-1.405-.45-.553-.676-1.222-.676-2.005 0-.614.123-1.141.369-1.582.246-.441.58-.804 1.004-1.089a4.494 4.494 0 0 1 1.47-.629 7.536 7.536 0 0 1 1.77-.201zm-15.113.188h9.563v2.166H9.506v9.646H6.789v-9.646H3.375z",
    },
    additions: 42,
    deletions: 9,
    summary: (
      <>
        <InlineCode>normalizePath("a/../../b")</InlineCode> returned <InlineCode>"b"</InlineCode>{" "}
        instead of <InlineCode>"../b"</InlineCode>.
      </>
    ),
  },
];

const NPM_LOGO = {
  viewBox: "0 0 24 24",
  path: "M1.763 0C.786 0 0 .786 0 1.763v20.474C0 23.214.786 24 1.763 24h20.474c.977 0 1.763-.786 1.763-1.763V1.763C24 .786 23.214 0 22.237 0zM5.13 5.323l13.837.019-.009 13.836h-3.464l.01-10.382h-3.456L12.04 19.17H5.113z",
};
const LOGOS = new Map<string, Logo>([
  [
    "ramda",
    {
      viewBox: "0 0 256 306",
      path: "M22 25.1a77 77 0 0 1 99.2-12.4c17 11 29.3 28.8 34.1 48.4 1 3.8.8 8.4 4 11 6.2 1.6 12.6.5 18.8 1.6a80 80 0 0 1 41.2 25q3.9 4.1 6.1 9.5c8.1 16.7 9.4 35.5 12.8 53.5 3 24.1 7.3 48 11.3 72 3.6 22.3 7.4 44.7 6.3 67.3-5-1.9-9.3-5.7-11-10.9-2.6-8-3.4-16.6-4.4-25-.4-3.6-3.3-7-7.1-6.6-5.6 0-8 7-6.3 11.4 2.8 6.7 8 12 12.7 17.2 2.7 2.8 3.7 6.7 5.8 9.8 2.7 3.2 6.6 5 10.4 6.7-1.4.8-2.5 2.3-4.3 2.1-5.7.3-11.5 0-17.2 0-7.1 0-14.3.8-21.3-.6-9.8-24.4-21-48-31.7-72l-16-36c-6.2-13.2-11.5-26.8-18-39.8-1-4.6-3.7-8.5-5.4-12.7a189 189 0 0 0-9.2-19.6q-25.5 48.1-50 96.5c-14 27.8-29.2 55-42 83.3l-39-.5c33.7-63.4 66.4-127.3 99.5-191q4.7-8.4 8.3-17.3c-6.4 1.9-12.2 5.4-18.8 6.5A73 73 0 0 1 50 97.4c16.3-14.9 39.4-20.5 61-19.4a50 50 0 0 0-8.3-16.2c4.5-8.2 11.7-14 18.7-20-10.1-1.1-18.8 5.7-25 12.9q-5.9-4-12.2-6.9c.7-7.4 4-14 7.4-20.4-8.2 2-13 9.8-15.4 17.3q-7.7-1-15.5-.5-1.4-8.7-.4-17.6c-6.5 4-6.3 12.4-6.3 19q-7.2 2.7-13.9 6.7-3.7-6.1-6.4-12.7c-3.2 5.6-.8 12.2 1.5 17.7q-3.9 5.7-7.2 12l-10-5.5c.9 4.8 4 8.6 8 11.2q-1.5 7.6-1.6 15.3l-10.3.8c2.8 3 6.9 3.8 10.8 4q1.5 6.3 3.7 12.2l-6.3 6.3q4.3-.6 8.5-2c3.6 3.4 8 5.6 12.3 8l-.8 4 4.2-2.7c8 2.3 16.8 3.4 24.8.6 5-1.5 9-5 13.9-6.8-1.9 8.6-9 15-16.6 18.6-11 5.3-24 3.8-35.1-.4a41 41 0 0 1-18.9-13.5A58 58 0 0 1 .2 86 83 83 0 0 1 22 25.1m162.6 121q-1.2 6.4.8 12.6c3.6 10 14.2 14.7 23 19.3l-2-6.7c-11.3-1.2-17.8-17.5-8.8-25.4l-3.3-7.7c-3.7 1.9-8.4 3.6-9.7 8m14.9 7c-1 4.7 0 10.4 5.1 12-1.2-4.1-2.1-8.7-5.1-12",
    },
  ],
  [
    "date-fns",
    {
      viewBox: "0 0 24 24",
      path: "M1.065 6.534C.355 8.246 0 10.068 0 11.999c0 1.932.355 3.754 1.065 5.466a13.768 13.768 0 0 0 3.068 4.549h2.685c-2.784-2.756-4.176-6.094-4.176-10.015 0-3.92 1.392-7.258 4.176-10.014H4.133a13.768 13.768 0 0 0-3.068 4.549Zm21.869 10.931c.71-1.712 1.066-3.534 1.066-5.466 0-1.931-.356-3.753-1.066-5.465a13.768 13.768 0 0 0-3.068-4.549h-2.685c2.784 2.756 4.176 6.094 4.176 10.014 0 3.921-1.392 7.259-4.176 10.015h2.685a13.768 13.768 0 0 0 3.068-4.549ZM11.63 3.299H9.854v10.21h1.776v-.033l7.218-7.218-1.151-1.151-6.067 6.067V3.299Z",
    },
  ],
  [
    "semver",
    {
      viewBox: "0 0 24 24",
      path: "M.357 9.024A12.07 12.07 0 002.97 19.867a12.051 12.051 0 0010.38 4.063c7.768-.703 13.086-9.799 9.517-16.8-.416-1.19-2.07-.368-1.903.596.287.7.526 1.421.713 2.155a9.983 9.983 0 01-3.926 10.25 9.965 9.965 0 01-14.807-3.809A9.984 9.984 0 014.44 5.448a9.968 9.968 0 014.85-3.044 9.868 9.868 0 017.02.631.333.333 0 01.155.429l-3.962 10.62c-.107.81-.69.786-.797 0l-2.38-7.37a1.572 1.572 0 00-.773-.988c-1.19-.56-3.093.667-2.379 2.155l3.914 10.441c.524 1.393 1.023 1.834 2.058 1.834s1.535-.44 2.058-1.834L20 3.94a1.036 1.036 0 00-.369-1.19C13.1-2.907 2.32.641.357 9.023z",
    },
  ],
  [
    "lodash",
    {
      viewBox: "0 0 24 24",
      path: "m0 20.253h24v2.542h-24zm18.061-15.041.223.031c1.933-.071 3.885 1.006 4.882 2.674.844 1.566.976 3.458.712 5.187-.204 1.657-1.149 3.234-2.644 4.027-2.177 1.139-5.085 1.017-7.017-.59-1.994-1.942-2.461-5.136-1.444-7.678.711-2.207 3-3.661 5.288-3.63zm.234 1.8h-.183c-1.424-.03-2.777.915-3.285 2.237-.732 1.831-.732 4.17.691 5.695 1.17 1.434 3.458 1.597 4.882.438 1.525-1.312 1.83-3.59 1.322-5.451-.275-1.648-1.78-2.929-3.458-2.929zm-18.295-5.807h2.237v14.847h8.848v1.831h-11.085z",
    },
  ],
  [
    "zustand",
    {
      viewBox: "0 0 128 128",
      path: "M100 4q4 3 6 8 1 6-1 12l-2 9q3 6 9 11l2-1 8 2 4 5q0 6-3 10t-6 3v3q1 24-16 41-16 14-36 16h-3q-25 1-44-16A55 55 0 0 1 4 67q2-11 7-21c3-4 3-4 3-9l-1-2q-1-11 5-20 4-4 10-3t11 7v2l2-1q9-3 18-4h2l17 2 1-3q6-14 21-11ZM35 53a7 7 0 1 0 14 0a7 7 0 1 0-14 0ZM93 39a7 7 0 1 0 14 0a7 7 0 1 0-14 0ZM54 65a25 25 0 1 0 50 0a25 25 0 1 0-50 0ZM69 53q0-6 9-7t11 4q0 5-6 8l1 11q7-7 14-5-8 3-14 10l-1 8-7 2-2-10q-5-4-13-3 4-6 15-3l-1-10q-6-1-6-5Z",
    },
  ],
  [
    "luxon",
    {
      viewBox: "0 0 180 180",
      path: "M90 0a90 90 0 1 1 0 180A90 90 0 1 1 90 0Zm0 13a77 77 0 1 0 0 154 77 77 0 1 0 0-154Zm0 51a65 40 0 1 1 0 80 65 40 0 1 1 0-80Zm0 11a53 29 0 1 0 0 58 53 29 0 1 0 0-58ZM87 39h6l4 66q-5 9-15 3L49 78l4-5 30 19Z",
    },
  ],
  ["ms", { viewBox: "0 0 24 24", path: "M12 1.61 24 22.39H0Z" }],
]);

const BUGS = [
  ...PULL_REQUESTS.map((bug) => ({ ...bug, label: "Pull request" })),
  ...npmBugs.map((bug) => ({
    ...bug,
    logo: LOGOS.get(bug.slug) ?? NPM_LOGO,
    url: `${BUGS_ROUTE}/${bug.slug}#the-fix`,
    label: "Proposed patch",
    summary: <ContentBlocks blocks={[{ kind: "paragraph", text: bug.summary }]} />,
  })),
];

const ProjectLogo = (props: LogoProps) => (
  <svg
    aria-hidden
    viewBox={props.logo.viewBox}
    className={cn("shrink-0 fill-current", props.className)}
  >
    <path d={props.logo.path} />
  </svg>
);

interface FixLinkProps {
  bug: (typeof BUGS)[number];
}

const FixLink = (props: FixLinkProps) => (
  <a
    href={props.bug.url}
    aria-label={`${props.bug.project} ${props.bug.label.toLowerCase()}, ${props.bug.additions} lines added, ${props.bug.deletions} removed`}
    className="rounded-xs font-mono text-xs/5 whitespace-nowrap tabular-nums underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint"
  >
    <span className="text-success">+{props.bug.additions}</span>{" "}
    <span className="text-destructive">−{props.bug.deletions}</span>
  </a>
);

interface BugSourceProps {
  slug: string;
}

export const BugSource = (props: BugSourceProps) => {
  const bug = BUGS.find((innerBug) => innerBug.slug === props.slug);
  if (!bug) return null;
  return (
    <p className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <span className="flex items-center gap-2 text-foreground">
        <ProjectLogo logo={bug.logo} className="h-4 w-6" />
        {bug.project}
      </span>
      <Link href={bug.url}>{bug.label}</Link>
      <FixLink bug={bug} />
    </p>
  );
};

interface FoundBugsProps {
  limit?: number;
}

export const FoundBugs = (props: FoundBugsProps) => {
  const bugs = props.limit === undefined ? BUGS : BUGS.slice(0, props.limit);
  return (
    <>
      <Table.Root>
        <Table.Head>
          <Table.HeadCell>Project</Table.HeadCell>
          <Table.HeadCell>Bug</Table.HeadCell>
          <Table.HeadCell className="text-right">Fix</Table.HeadCell>
        </Table.Head>
        <Table.Body>
          {bugs.map((bug) => (
            <Table.Row key={bug.url}>
              <Table.Cell className="whitespace-nowrap max-sm:pointer-coarse:[&_a]:py-3.5">
                <span className="flex items-center gap-2">
                  <ProjectLogo logo={bug.logo} className="h-3.5 w-5 text-foreground" />
                  <Link href={`${BUGS_ROUTE}/${bug.slug}`}>{bug.project}</Link>
                </span>
              </Table.Cell>
              <Table.Cell className="text-pretty">{bug.summary}</Table.Cell>
              <Table.Cell className="text-right max-sm:text-left">
                <FixLink bug={bug} />
              </Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Root>
      {bugs.length < BUGS.length && <BugsLink count={BUGS.length - bugs.length} />}
    </>
  );
};
