export const generateLoop = <Owner>(
  owner: Owner,
  createName: (owner: Owner) => string,
  list: string,
  element: string,
  code: string,
): string => {
  const position = createName(owner);
  const low = createName(owner);
  const subsets = createName(owner);
  const size = createName(owner);
  return `for (let ${position} = 0, ${low} = ${list}.low, ${subsets} = ${low} === undefined && !Array.isArray(${list}), ${size} = ${low} !== undefined ? ${list}.high - ${low} + 1 : ${subsets} ? H.lazySubsetCount(${list}) : ${list}.length; ${position} < ${size}; ${position}++) { const ${element} = ${low} !== undefined ? ${low} + ${position} : ${subsets} ? H.lazySubsetAt(${list}, ${position}) : ${list}[${position}]; ${code} }`;
};
