import { TlaConfigError } from "../../tla-ts/src/errors";
import { STUDY_REVISIONS } from "../study-revisions";
import { getNpmDirectory, type NpmRepository } from "./npm-corpus";

export const getStudyRevision = (args: string[]) => {
  if (args.length === 0) return undefined;
  if (args.length !== 2 || args[0] !== "--revision")
    throw new TlaConfigError("Expected --revision followed by one study slug.");
  const slug = args[1];
  const revision = STUDY_REVISIONS.get(slug);
  if (!revision) throw new TlaConfigError(`No alternate patch for ${slug}.`);
  return { slug, ...revision };
};

export const getStudyRepository = (
  repositories: NpmRepository[],
  name: string,
  revision: ReturnType<typeof getStudyRevision>,
) => {
  const pin = repositories.find((repository) => repository.packages.includes(name));
  if (!pin) throw new TlaConfigError(`Unknown npm package: ${name}`);
  if (!revision) return pin;
  return {
    ...pin,
    commit: revision.commit,
    directory: getNpmDirectory(pin.repository, revision.commit),
  };
};
