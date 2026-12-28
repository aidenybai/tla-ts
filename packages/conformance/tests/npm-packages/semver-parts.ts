export const PARTS = [0, 1, 999_999];

export const isVersion = (major: number, minor: number, patch: number) =>
  [major, minor, patch].every((part) => part >= 0 && part <= 999_999);
