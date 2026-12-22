import { useState } from "react";

export const Raw = () => {
  const [isBold, setIsBold] = useState(false);
  return (
    <button
      onClick={() => setIsBold(!isBold)}
      dangerouslySetInnerHTML={{
        __html: isBold ? "<b title='x'>a &amp; b</b>" : "<b>a &amp; b</b>",
      }}
    />
  );
};
