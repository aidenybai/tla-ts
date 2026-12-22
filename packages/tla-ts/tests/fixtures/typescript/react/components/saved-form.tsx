import { useState } from "react";

export const Toggle = () => {
  const [isSaved, setIsSaved] = useState(false);
  return (
    <form action={() => setIsSaved(!isSaved)}>
      <p>{String(isSaved)}</p>
    </form>
  );
};
