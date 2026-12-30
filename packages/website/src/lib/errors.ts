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

export class MissingTableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingTableError";
  }
}

export class UnsupportedFontError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedFontError";
  }
}

export class StateSpaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StateSpaceError";
  }
}
