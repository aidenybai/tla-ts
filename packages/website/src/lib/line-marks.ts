import type { Mark } from "./site-data";

const NO_MARKS: Mark[] = [];

export const getLineMarks = (lines: string[], marks: Mark[]) => {
  let offset = 0;
  return lines.map((line) => {
    const start = offset;
    offset += line.length + 1;
    const lineMarks = marks
      .filter((mark) => mark.start < start + line.length && mark.end > start)
      .map((mark) => ({ name: mark.name, start: mark.start - start, end: mark.end - start }));
    return lineMarks.length > 0 ? lineMarks : NO_MARKS;
  });
};

export const getLineHoveredName = (marks: Mark[], hoveredName: string | undefined) =>
  marks.some((mark) => mark.name === hoveredName) ? hoveredName : undefined;
