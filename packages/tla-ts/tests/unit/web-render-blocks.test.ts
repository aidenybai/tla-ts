import { describe, expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getState = (contentType: string) =>
  `[objs |-> PackHeap(<<[iface |-> "Document", slots |-> [contentType |-> N("${contentType}"), first |-> Null, blocks |-> {}]], [iface |-> "HTMLLinkElement", slots |-> [doc |-> [type |-> "object", id |-> 1]]]>>)]`;
const DOCUMENT = `[type |-> "object", id |-> 1]`;
const LINK = `[type |-> "object", id |-> 2]`;

describe("render blocking", () => {
  it("only takes elements of an HTML document without a body", async () => {
    const rows = await print(
      ["text/html", "application/xhtml+xml"].map(
        (contentType) =>
          `BlocksOf(BlocksOn(${getState(contentType)}, ${LINK}), ${DOCUMENT}) = {${LINK}}`,
      ),
      { isNative: false },
    );
    expect(rows).toEqual(["TRUE", "FALSE"]);
  });

  it("holds an HTML document until its body is there", async () => {
    const rows = await print(
      ["text/html", "application/xhtml+xml"].map(
        (contentType) => `BlocksDocument(${getState(contentType)}, ${DOCUMENT})`,
      ),
      { isNative: false },
    );
    expect(rows).toEqual(["TRUE", "FALSE"]);
  });
});
