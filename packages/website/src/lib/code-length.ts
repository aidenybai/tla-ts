import { TlaError } from "../../../tla-ts/src/errors";

const MOST_CODE_CHARACTERS = 20_000_000;

export const checkCodeLength = (length: number) => {
  if (length > MOST_CODE_CHARACTERS) {
    throw new TlaError(
      `tla-ts can't check a program whose TLA+ spec has more than ${MOST_CODE_CHARACTERS} characters on the website: this program's has ${length}, which the page could run out of memory to show and check`,
    );
  }
};
