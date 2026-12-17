import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import type { checkNpmFile, NpmRepository } from "./npm-corpus";

interface NpmResultPosition {
  file: string;
  position: number;
  bytes: number;
}

interface NpmJournal {
  path: string;
  repository: NpmRepository;
  totalFiles: number;
  entries: NpmResultPosition[];
}

export const createNpmJournal = (
  path: string,
  repository: NpmRepository,
  files: string[],
): NpmJournal => {
  fileSystem.writeFileSync(
    path,
    `${JSON.stringify({ packages: repository.packages, repository: repository.repository, commit: repository.commit, files })}\n`,
  );
  return { path, repository, totalFiles: files.length, entries: [] };
};

export const appendNpmResult = (
  journal: NpmJournal,
  result: Awaited<ReturnType<typeof checkNpmFile>>,
) => {
  const text = `${JSON.stringify(result)}\n`;
  const position = fileSystem.statSync(journal.path).size;
  fileSystem.appendFileSync(journal.path, text);
  journal.entries.push({ file: result.file, position, bytes: Buffer.byteLength(text) - 1 });
};

export const writeNpmReport = (path: string, journal: NpmJournal) => {
  const header = JSON.stringify(
    {
      packages: journal.repository.packages,
      repository: journal.repository.repository,
      commit: journal.repository.commit,
      totalFiles: journal.totalFiles,
      completedFiles: journal.entries.length,
      results: [],
    },
    null,
    2,
  );
  const temporary = `${path}.tmp`;
  const input = fileSystem.openSync(journal.path, "r");
  try {
    const output = fileSystem.openSync(temporary, "w");
    try {
      fileSystem.writeFileSync(output, `${header.slice(0, header.lastIndexOf("[]"))}[`);
      if (journal.entries.length > 0) {
        const buffer = Buffer.allocUnsafe(64 * 1024);
        const entries = journal.entries.toSorted((left, right) =>
          left.file.localeCompare(right.file),
        );
        for (let index = 0; index < entries.length; index++) {
          const entry = entries[index];
          fileSystem.writeFileSync(output, index === 0 ? "\n    " : ",\n    ");
          let position = entry.position;
          let remaining = entry.bytes;
          while (remaining > 0) {
            const read = fileSystem.readSync(
              input,
              buffer,
              0,
              Math.min(buffer.length, remaining),
              position,
            );
            if (read === 0) throw new TlaConfigError(`Incomplete npm journal: ${journal.path}`);
            let written = 0;
            while (written < read)
              written += fileSystem.writeSync(output, buffer, written, read - written);
            position += read;
            remaining -= read;
          }
        }
      }
      fileSystem.writeFileSync(output, journal.entries.length === 0 ? "]\n}\n" : "\n  ]\n}\n");
    } finally {
      fileSystem.closeSync(output);
    }
    fileSystem.renameSync(temporary, path);
  } finally {
    fileSystem.closeSync(input);
    fileSystem.rmSync(temporary, { force: true });
  }
};
