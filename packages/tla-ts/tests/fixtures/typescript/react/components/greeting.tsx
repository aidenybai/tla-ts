const people: Record<string, { first: string }> = { ada: { first: "Ada" }, lin: { first: "Lin" } };

export const Greeting = ({ id }: { id: "ada" | "lin" | "max" }) => <p>Hello, {people[id].first}</p>;
