interface InlinePart {
  text: string;
  offset: number;
  href?: string;
  code?: boolean;
}

export const getInlineParts = (text: string) => {
  const parts: InlinePart[] = [];
  let offset = 0;
  for (const match of text.matchAll(/`([^`]*)`|\[((?:[^`\]]|`[^`]*`)+)\]\(([^)]+)\)/g)) {
    if (match.index > offset) parts.push({ text: text.slice(offset, match.index), offset });
    const href = match[3];
    parts.push(
      href === undefined
        ? { text: match[1], offset: match.index, code: true }
        : { text: match[2], offset: match.index, href },
    );
    offset = match.index + match[0].length;
  }
  if (offset < text.length) parts.push({ text: text.slice(offset), offset });
  return parts;
};
