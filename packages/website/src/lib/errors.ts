export class MissingRootError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingRootError";
  }
}

export class UnsupportedProseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedProseError";
  }
}

export class FontBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FontBuildError";
  }
}
