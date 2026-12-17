import { useState } from "react";

export const Menu = () => {
  const [isInside, setIsInside] = useState(false);
  return (
    <nav>
      <button onClick={(event) => setIsInside(event.currentTarget.closest("nav") !== null)}>
        {isInside ? "inside" : "outside"}
      </button>
    </nav>
  );
};
