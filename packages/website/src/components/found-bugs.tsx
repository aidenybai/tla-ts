import { IconDownload, IconStar } from "@pierre/icons";
import type { ReactNode, Ref } from "react";
import { cn } from "cn";
import { featuredBugs, npmBugCount, npmHighlights } from "virtual:site-data";
import { ContentBlocks } from "@/components/content";
import { BugsLink } from "@/components/project-links";
import { Link } from "@/components/ui/link";
import { Table } from "@/components/ui/table";
import { type BugListing, type BugPreview, getDiffSummary } from "@/lib/site-data";
import { BUGS_ROUTE, getBugPatchRoute } from "@/router";

interface BugNameProps {
  bug: BugPreview;
}

interface LogoProps extends BugNameProps {
  className: string;
}

const NPM_LOGO = {
  viewBox: "0 0 24 24",
  path: "M1.763 0C.786 0 0 .786 0 1.763v20.474C0 23.214.786 24 1.763 24h20.474c.977 0 1.763-.786 1.763-1.763V1.763C24 .786 23.214 0 22.237 0zM5.13 5.323l13.837.019-.009 13.836h-3.464l.01-10.382h-3.456L12.04 19.17H5.113z",
};

export const ProjectLogo = (props: LogoProps) => {
  const logo = props.bug.logo ?? NPM_LOGO;
  return (
    <svg
      aria-hidden
      viewBox={logo.viewBox}
      className={cn("shrink-0 fill-current", props.className)}
    >
      <path d={logo.path} />
    </svg>
  );
};

interface BugProps {
  bug: BugListing;
}

export const FixLink = (props: BugProps) => (
  <a
    href={getBugPatchRoute(props.bug.slug)}
    aria-label={`${props.bug.project} proposed patch, ${getDiffSummary(props.bug.additions, props.bug.deletions)}. ${props.bug.title.replaceAll("`", "")}`}
    className="relative z-10 rounded-xs font-mono text-xs/5 whitespace-nowrap tabular-nums underline-offset-4 pointer-coarse:-my-4 pointer-coarse:py-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint"
  >
    <span className="text-success">+{props.bug.additions}</span>{" "}
    <span className="text-destructive">−{props.bug.deletions}</span>
  </a>
);

const COUNT_FORMAT = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

interface ProjectStatsProps {
  bug: BugListing;
  className?: string;
}

export const ProjectStats = (props: ProjectStatsProps) => (
  <span
    className={cn(
      "flex shrink-0 items-center gap-2.5 text-xs text-faint tabular-nums",
      props.className,
    )}
  >
    {props.bug.stars > 0 && (
      <span className="flex items-center gap-1" title="GitHub stars">
        <IconStar className="size-3" />
        {COUNT_FORMAT.format(props.bug.stars)}
      </span>
    )}
    {props.bug.downloads > 0 && (
      <span className="flex items-center gap-1" title="npm downloads per week">
        <IconDownload className="size-3" />
        {COUNT_FORMAT.format(props.bug.downloads)}
      </span>
    )}
  </span>
);

interface FinderLinkProps {
  finder: string;
}

const FinderLink = (props: FinderLinkProps) => (
  <Link href={`https://github.com/${props.finder}`}>@{props.finder}</Link>
);

const MAX_CONTRIBUTORS = 5;

interface ContributorsProps {
  bugs: BugListing[];
}

export const Contributors = (props: ContributorsProps) => {
  const contributors = [...Map.groupBy(props.bugs, (bug) => bug.finder)]
    .toSorted((first, second) => second[1].length - first[1].length)
    .slice(0, MAX_CONTRIBUTORS);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-faint">
      <h2>Top contributors</h2>
      <ol className="contents">
        {contributors.map((contributor) => (
          <li key={contributor[0]} className="tabular-nums">
            <FinderLink finder={contributor[0]} /> {contributor[1].length.toLocaleString("en-US")}
          </li>
        ))}
      </ol>
    </div>
  );
};

export const BugDetails = (props: BugProps) => (
  <div className="mt-6">
    <Table.Root>
      <Table.Head>
        <Table.HeadCell>Project</Table.HeadCell>
        {props.bug.stars > 0 && <Table.HeadCell>Stars</Table.HeadCell>}
        {props.bug.downloads > 0 && <Table.HeadCell>Downloads</Table.HeadCell>}
        <Table.HeadCell>Patch</Table.HeadCell>
        <Table.HeadCell>Found by</Table.HeadCell>
      </Table.Head>
      <Table.Body>
        <Table.Row>
          <Table.Cell>
            <span className="flex items-center gap-2">
              <ProjectLogo bug={props.bug} className="size-4" />
              {props.bug.project}
            </span>
          </Table.Cell>
          {props.bug.stars > 0 && (
            <Table.Cell label="Stars">{COUNT_FORMAT.format(props.bug.stars)}</Table.Cell>
          )}
          {props.bug.downloads > 0 && (
            <Table.Cell label="Downloads">
              {COUNT_FORMAT.format(props.bug.downloads)}/week
            </Table.Cell>
          )}
          <Table.Cell label="Patch">
            <FixLink bug={props.bug} />
          </Table.Cell>
          <Table.Cell label="Found by" className="sm:whitespace-nowrap">
            <FinderLink finder={props.bug.finder} />
          </Table.Cell>
        </Table.Row>
      </Table.Body>
    </Table.Root>
  </div>
);

export const BugName = (props: BugNameProps) => (
  <span className="flex min-w-0 items-center gap-2 text-foreground">
    <ProjectLogo bug={props.bug} className="h-3.5 w-5" />
    <a
      href={`${BUGS_ROUTE}/${props.bug.slug}`}
      aria-label={`${props.bug.project} case study. ${props.bug.title.replaceAll("`", "")}`}
      className="truncate font-medium outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-faint"
    >
      {props.bug.project}
    </a>
  </span>
);

interface BugCardsProps {
  bugs: BugListing[];
}

const BugCards = (props: BugCardsProps) => (
  <ul className="overflow-hidden rounded-[0.875rem] border font-sans text-sm">
    {props.bugs.map((bug) => (
      <li
        key={bug.slug}
        className="relative flex flex-col gap-1 border-b px-4 py-3 wrap-anywhere last:border-b-0 hover:bg-muted/50"
      >
        <div className="flex items-center justify-between gap-4">
          <BugName bug={bug} />
          <FixLink bug={bug} />
        </div>
        <div className="[&_code]:box-decoration-clone [&_code]:wrap-anywhere [&_code]:whitespace-normal">
          <ContentBlocks blocks={[{ kind: "paragraph", text: bug.summary }]} />
        </div>
      </li>
    ))}
  </ul>
);

const blogBugs = [...featuredBugs, ...npmHighlights].slice(0, 5);

export const FoundBugs = () => (
  <>
    <BugCards bugs={blogBugs} />
    <BugsLink count={featuredBugs.length + npmBugCount - blogBugs.length} />
  </>
);

interface BugMapFrameProps {
  ref?: Ref<HTMLElement>;
  className?: string;
  children: ReactNode;
}

export const BugMapFrame = (props: BugMapFrameProps) => (
  <figure
    ref={props.ref}
    className={cn(
      "relative ml-[calc(50%-min(50vw,430px))] flex h-[min(65vw+2rem,clamp(25rem,60svh,37rem))] w-[min(100vw,860px)] flex-col font-sans text-sm",
      props.className,
    )}
  >
    {props.children}
  </figure>
);
