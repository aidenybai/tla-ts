export class MissingCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingCommandError";
  }
}

export class MissingSpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingSpecError";
  }
}

export class SuiteFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SuiteFileError";
  }
}

export class ValueFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValueFileError";
  }
}
