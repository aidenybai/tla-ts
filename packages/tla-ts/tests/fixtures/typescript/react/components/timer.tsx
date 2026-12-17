import { useState } from "react";

export const Later = () => {
  const [isShown, setIsShown] = useState(false);
  return (
    <button onClick={() => setTimeout(() => setIsShown(true), 0)}>
      {isShown ? "shown" : "hidden"}
    </button>
  );
};
