import { ContentBlocks, Text } from "@/components/content";
import { Section } from "@/components/section";
import type { Change, Release } from "@/lib/changelog";

interface ChangeProps {
  change: Change;
}

const ChangelogSource = (props: ChangeProps) => (
  <span className="ms-1.5 inline-flex items-center gap-1 align-middle text-xs whitespace-nowrap">
    {props.change.author !== undefined && (
      <img
        src={`https://github.com/${props.change.author}.png?size=40`}
        alt={`@${props.change.author}`}
        width={16}
        height={16}
        loading="lazy"
        className="size-4 rounded-full bg-muted"
      />
    )}
    {props.change.pullRequest && (
      <a
        href={props.change.pullRequest.href}
        className="rounded-xs text-faint tabular-nums transition-colors duration-150 ease-out hover:text-prose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-faint pointer-coarse:py-1.5"
      >
        #{props.change.pullRequest.number}
      </a>
    )}
  </span>
);

const ChangelogChange = (props: ChangeProps) => (
  <li>
    <Text text={props.change.text} />
    <ChangelogSource change={props.change} />
    {props.change.blocks.length > 0 && (
      <div className="mt-2 flex flex-col gap-2">
        <ContentBlocks blocks={props.change.blocks} />
      </div>
    )}
  </li>
);

interface ReleaseProps {
  release: Release;
}

const ChangelogRelease = (props: ReleaseProps) => (
  <Section.Root>
    <div className="flex items-center gap-2">
      <Section.Title id={props.release.version}>{props.release.version}</Section.Title>
      <span className="rounded-full bg-muted px-2 py-0.5 text-[0.6875rem]/4 text-muted-foreground">
        {props.release.groups[0].title.replace(" Changes", "")}
      </span>
    </div>
    {props.release.groups.map((group) => (
      <div key={group.title} className="flex flex-col gap-3">
        <h3 className="font-serif text-foreground italic">{group.title}</h3>
        <ul className="flex list-disc flex-col gap-2.5 pl-5 text-pretty wrap-anywhere marker:text-faint [&_code]:box-decoration-clone [&_code]:wrap-anywhere [&_code]:whitespace-normal">
          {group.changes
            .map((change, index) => ({ change, order: index }))
            .map((item) => (
              <ChangelogChange key={item.order} change={item.change} />
            ))}
        </ul>
      </div>
    ))}
  </Section.Root>
);

interface VersionsProps {
  releases: Release[];
}

const ChangelogVersions = (props: VersionsProps) => (
  <nav
    aria-label="Versions"
    className="sticky top-28 col-start-3 row-span-2 row-start-1 max-h-[calc(100dvh-12rem)] self-start overflow-y-auto overscroll-contain max-lg:hidden"
  >
    <ul className="flex flex-col">
      {props.releases.map((release) => (
        <li key={release.version}>
          <a
            href={`#${release.version}`}
            className="flex min-h-7 w-max items-center rounded-xs py-1 text-sm text-faint tabular-nums transition-colors duration-150 ease-out hover:text-prose focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-faint"
          >
            {release.version}
          </a>
        </li>
      ))}
    </ul>
  </nav>
);

export const Changelog = {
  Release: ChangelogRelease,
  Versions: ChangelogVersions,
};
