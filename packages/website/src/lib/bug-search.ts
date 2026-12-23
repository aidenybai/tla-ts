import { previews } from "virtual:bug-map";

const getTerms = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

export const findBugs = (query: string) => {
  const terms = getTerms(query);
  const getRank = (project: string) => {
    const name = project.toLowerCase();
    if (terms.length === 0 || name === terms.join(" ")) return 0;
    if (name.startsWith(terms[0])) return 1;
    return terms.some((term) => name.includes(term)) ? 2 : 3;
  };
  return previews
    .filter((bug) => {
      const text = `${bug.project} ${bug.title}`.toLowerCase();
      return terms.every((term) => text.includes(term));
    })
    .toSorted(
      (first, second) =>
        getRank(first.project) - getRank(second.project) ||
        second.stars - first.stars ||
        first.project.localeCompare(second.project),
    );
};

export const splitMatches = (text: string, query: string) => {
  const terms = getTerms(query).map((term) => term.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = terms.length > 0 ? text.split(new RegExp(`(${terms.join("|")})`, "i")) : [text];
  return parts.map((part, order) => ({ part, order, isMatch: order % 2 === 1 }));
};
