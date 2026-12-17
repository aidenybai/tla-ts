import { TlaConfigError } from "../../tla-ts/src/errors";
import { runPool, WORKERS } from "./hosts";
import { fetchNpmRepository, getNpmFiles, getNpmRepositories } from "./npm-corpus";

const args = process.argv.slice(2);
if (args.length !== 0 && (args.length !== 2 || args[0] !== "--package"))
  throw new TlaConfigError("Usage: fetch-npm [--package <name>]");
if (!Number.isSafeInteger(WORKERS) || WORKERS < 1)
  throw new TlaConfigError("CONFORMANCE_WORKERS must be a positive integer.");

const repositories = getNpmRepositories(args[1]);
await runPool(repositories, WORKERS, async (repository) => {
  await fetchNpmRepository(repository);
  const files = await getNpmFiles(repository);
  console.log(
    `${repository.packages.join(", ")} at ${repository.commit}: ${files.length} source/test files`,
  );
});
