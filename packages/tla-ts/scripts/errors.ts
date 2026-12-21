export class RecordingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecordingError";
  }
}

export class ScriptUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptUsageError";
  }
}

export class SpecificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpecificationError";
  }
}

export class WebIdlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebIdlError";
  }
}
