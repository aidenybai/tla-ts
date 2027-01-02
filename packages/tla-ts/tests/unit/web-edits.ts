export const RUN_EDITS = `const select = (markup) => {
  host.innerHTML = markup;
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  const points = {};
  while (walker.nextNode()) for (const mark of "[]") {
    const text = walker.currentNode;
    const offset = text.data.indexOf(mark);
    if (offset < 0) continue;
    text.deleteData(offset, 1);
    points[mark] = [text, offset];
  }
  getSelection().setBaseAndExtent(...points["["], ...points["]"]);
};
const expectSame = (name, actual, wanted) => {
  if (actual !== wanted) throw new Error(name + " gives " + actual + " and not " + wanted);
};
const runEach = (edits) => {
  for (const [command, value, before, after] of edits) {
    select(before);
    expectSame(command + " of " + before, document.execCommand(command, false, value), true);
    expectSame(command + " of " + before, host.innerHTML, after);
  }
  host.remove();
};`;
