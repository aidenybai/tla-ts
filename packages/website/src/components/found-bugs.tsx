import { cn } from "cn";
import { Tooltip } from "@/components/ui/tooltip";

const DIFF_SQUARES = 5;

interface Logo {
  viewBox: string;
  path: string;
}

interface LogoProps {
  logo: Logo;
  className: string;
}

const BUGS = [
  {
    project: "t3code",
    url: "https://github.com/pingdotgg/t3code",
    logo: {
      viewBox: "15.5309 37 94.3941 56.96",
      path: "M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509ZM86.7253 93.96C82.832 93.96 78.9653 93.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.0853 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.752 69.6133 90.0853 69 86.4053 69H80.4853V60.44L96.0853 42.76L97.5253 47.4H68.1653V37H107.365V45.4L91.8453 63.08L85.2853 59.32H89.0453C95.9253 59.32 101.125 60.8667 104.645 63.96C108.165 67.0533 109.925 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 99.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z",
    },
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
  {
    project: "Effect",
    url: "https://github.com/Effect-TS/effect",
    logo: {
      viewBox: "0 0 24 24",
      path: "M11.846.007a.8.8 0 0 0-.312.103L.454 6.346a.8.8 0 0 0-.397.855.8.8 0 0 0 .408.78L3.99 9.976 1.033 11.64a.76.76 0 0 0-.374.838c-.033.265.07.541.378.715l10.546 5.967a.8.8 0 0 0 .61.073.8.8 0 0 0 .27-.094l10.548-5.968c.31-.175.412-.454.376-.72a.76.76 0 0 0-.383-.79l-3.01-1.693 3.554-2.012a.8.8 0 0 0 .399-.836.8.8 0 0 0-.412-.753L12.455.13a.8.8 0 0 0-.28-.097.8.8 0 0 0-.227-.033m6.482 10.853 2.78 1.566-9.205 5.21-9.21-5.213 2.76-1.554 5.99 3.387a.83.83 0 0 0 .638.076.8.8 0 0 0 .285-.098zm3.572 6.03a.75.75 0 0 0-.35.098l-9.67 5.47-9.635-5.45a.75.75 0 0 0-1.01.267.717.717 0 0 0 .27.99l9.976 5.644a.75.75 0 0 0 .372.098c.079 0 .294-.026.46-.117l9.978-5.645a.716.716 0 0 0 .27-.99.75.75 0 0 0-.661-.364",
    },
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
  {
    project: "SolidJS",
    url: "https://github.com/solidjs/solid",
    logo: {
      viewBox: "0 0 24 24",
      path: "M11.558.788A9.082 9.082 0 0 0 9.776.99l-.453.15c-.906.303-1.656.755-2.1 1.348l-.301.452-2.035 3.528c.426-.387.974-.698 1.643-.894h.001l.613-.154h.001a8.82 8.82 0 0 1 1.777-.206c2.916-.053 6.033 1.148 8.423 2.36 2.317 1.175 3.888 2.32 3.987 2.39L24 5.518c-.082-.06-1.66-1.21-3.991-2.386-2.393-1.206-5.521-2.396-8.45-2.343zM8.924 5.366a8.634 8.634 0 0 0-1.745.203l-.606.151c-1.278.376-2.095 1.16-2.43 2.108-.334.948-.188 2.065.487 3.116.33.43.747.813 1.216 1.147L12.328 10h.001a6.943 6.943 0 0 1 6.013 1.013l2.844-.963c-.17-.124-1.663-1.2-3.91-2.34-2.379-1.206-5.479-2.396-8.352-2.344zm5.435 4.497a6.791 6.791 0 0 0-1.984.283L2.94 13.189 0 18.334l9.276-2.992a6.945 6.945 0 0 1 7.408 2.314v.001c.695.903.89 1.906.66 2.808l2.572-4.63c.595-1.041.45-2.225-.302-3.429a6.792 6.792 0 0 0-5.255-2.543zm-3.031 5.341a6.787 6.787 0 0 0-2.006.283L.008 18.492c.175.131 2.02 1.498 4.687 2.768 2.797 1.332 6.37 2.467 9.468 1.712l.454-.152h.002c1.278-.376 2.134-1.162 2.487-2.09.353-.93.207-2.004-.541-2.978a6.791 6.791 0 0 0-5.237-2.548z",
    },
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
  {
    project: "Ink",
    url: "https://github.com/vadimdemedes/ink",
    logo: {
      viewBox: "0 0 66 35",
      path: "M0 0h6v35H0zM12 0h6v35h-6zM18 0h3v14h-3zM21 7h3v14h-3zM24 14h3v14h-3zM27 21h3v14h-3zM30 28h3v7h-3zM33 0h6v35h-6zM45 0h6v35h-6zM51 14h6v7h-6zM57 7h3v21h-3zM60 0h3v14h-3zM60 21h3v14h-3zM63 0h3v7h-3zM63 28h3v7h-3z",
    },
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
  {
    project: "OpenTUI",
    url: "https://github.com/anomalyco/opentui",
    logo: { viewBox: "0 0 24 24", path: "M0 1.2v21.6h24V1.2Zm4.8 6h3.6v9.6H4.8Z" },
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
  {
    project: "TypeScript",
    url: "https://github.com/microsoft/TypeScript",
    logo: {
      viewBox: "0 0 24 24",
      path: "M1.125 0C.502 0 0 .502 0 1.125v21.75C0 23.498.502 24 1.125 24h21.75c.623 0 1.125-.502 1.125-1.125V1.125C24 .502 23.498 0 22.875 0zm17.363 9.75c.612 0 1.154.037 1.627.111a6.38 6.38 0 0 1 1.306.34v2.458a3.95 3.95 0 0 0-.643-.361 5.093 5.093 0 0 0-.717-.26 5.453 5.453 0 0 0-1.426-.2c-.3 0-.573.028-.819.086a2.1 2.1 0 0 0-.623.242c-.17.104-.3.229-.393.374a.888.888 0 0 0-.14.49c0 .196.053.373.156.529.104.156.252.304.443.444s.423.276.696.41c.273.135.582.274.926.416.47.197.892.407 1.266.628.374.222.695.473.963.753.268.279.472.598.614.957.142.359.214.776.214 1.253 0 .657-.125 1.21-.373 1.656a3.033 3.033 0 0 1-1.012 1.085 4.38 4.38 0 0 1-1.487.596c-.566.12-1.163.18-1.79.18a9.916 9.916 0 0 1-1.84-.164 5.544 5.544 0 0 1-1.512-.493v-2.63a5.033 5.033 0 0 0 3.237 1.2c.333 0 .624-.03.872-.09.249-.06.456-.144.623-.25.166-.108.29-.234.373-.38a1.023 1.023 0 0 0-.074-1.089 2.12 2.12 0 0 0-.537-.5 5.597 5.597 0 0 0-.807-.444 27.72 27.72 0 0 0-1.007-.436c-.918-.383-1.602-.852-2.053-1.405-.45-.553-.676-1.222-.676-2.005 0-.614.123-1.141.369-1.582.246-.441.58-.804 1.004-1.089a4.494 4.494 0 0 1 1.47-.629 7.536 7.536 0 0 1 1.77-.201zm-15.113.188h9.563v2.166H9.506v9.646H6.789v-9.646H3.375z",
    },
    additions: 0,
    deletions: 0,
    summary: "Placeholder: one sentence on the bug TLA-ts found.",
  },
];

const getDiffSquares = (additions: number, deletions: number) => {
  const total = additions + deletions;
  const added = total === 0 ? 0 : Math.round((additions / total) * DIFF_SQUARES);
  const deleted = total === 0 ? 0 : DIFF_SQUARES - added;
  return Array.from({ length: DIFF_SQUARES }, (_square, index) =>
    index < added ? "added" : index < added + deleted ? "deleted" : "neutral",
  );
};

const ProjectLogo = (props: LogoProps) => (
  <svg
    aria-hidden
    viewBox={props.logo.viewBox}
    className={cn("w-5 shrink-0 fill-current", props.className)}
  >
    <path d={props.logo.path} />
  </svg>
);

export const FoundBugs = () => (
  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
    <span>Bugs found in:</span>
    <ul className="-mx-1.5 flex flex-wrap items-center">
      {BUGS.map((bug) => (
        <li key={bug.url}>
          <Tooltip.Root>
            <Tooltip.Trigger
              render={
                <a
                  href={bug.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`${bug.project} (opens in a new tab)`}
                  className="flex h-8 items-center rounded-md px-1.5 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-faint pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center"
                />
              }
            >
              <ProjectLogo logo={bug.logo} className="h-4" />
            </Tooltip.Trigger>
            <Tooltip.Content side="bottom">{bug.project}</Tooltip.Content>
          </Tooltip.Root>
        </li>
      ))}
    </ul>
  </div>
);

export const CaseStudies = () => (
  <ul className="flex flex-col overflow-hidden rounded-xl border bg-card text-sm">
    {BUGS.map((bug) => (
      <li
        key={bug.url}
        className="relative flex items-start gap-3 px-3 py-2 not-last:border-b sm:items-center has-[a:hover]:bg-muted/50"
      >
        <ProjectLogo logo={bug.logo} className="mt-0.75 h-3.5 text-foreground sm:mt-0" />
        <div className="flex min-w-0 flex-1 flex-col sm:flex-row sm:gap-3">
          <a
            href={bug.url}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 font-medium text-foreground outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:outline-solid focus-visible:after:-outline-offset-2 focus-visible:after:outline-faint"
          >
            {bug.project}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          <p className="text-pretty text-muted-foreground sm:truncate">{bug.summary}</p>
        </div>
        <span className="mt-0.5 flex shrink-0 items-center gap-2 font-mono text-xs tabular-nums sm:mt-0">
          <span aria-hidden className="flex gap-1.5">
            <span className="text-success">+{bug.additions}</span>
            <span className="text-destructive">−{bug.deletions}</span>
          </span>
          <span className="sr-only">
            {bug.additions} lines added, {bug.deletions} removed
          </span>
          <span aria-hidden className="flex gap-px max-sm:hidden">
            {getDiffSquares(bug.additions, bug.deletions).map((kind, index) => (
              <span
                key={index}
                className={cn(
                  "size-2 rounded-[2px]",
                  kind === "added" && "bg-success",
                  kind === "deleted" && "bg-destructive",
                  kind === "neutral" && "bg-border",
                )}
              />
            ))}
          </span>
        </span>
      </li>
    ))}
  </ul>
);
