/** Builds a value when it is first needed, and keeps it. */
export const once = <Built>(build: () => Built) => {
  const built: Built[] = [];
  return () => {
    if (built.length === 0) built.push(build());
    return built[0];
  };
};
