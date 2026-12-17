import { useState } from "react";

export const Tags = ({ isRemovable, start }: { isRemovable: boolean; start?: "one" | "two" }) => {
  const [tags, setTags] = useState(start === "two" ? ["a", "b"] : ["a"]);
  const [selected, setSelected] = useState(0);
  const [shown, setShown] = useState("");
  return (
    <>
      <button
        disabled={tags.length === 1}
        onClick={() => setSelected((selected + 1) % tags.length)}
      >
        next
      </button>
      {isRemovable && (
        <button disabled={tags.length === 1} onClick={() => setTags(tags.slice(0, -1))}>
          remove
        </button>
      )}
      <button onClick={() => setShown(shown === "" ? tags[selected].toUpperCase() : "")}>
        {`show ${shown}`}
      </button>
    </>
  );
};
