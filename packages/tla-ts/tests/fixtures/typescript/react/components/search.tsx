import { useState } from "react";

let sent = "";

export const Search = () => {
  const [query, setQuery] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        sent = query;
      }}
    >
      <input value={query} onChange={(event) => setQuery(event.target.value)} />
      <p>{query}</p>
    </form>
  );
};

export const neverSendsB = (): boolean => sent !== "b";
