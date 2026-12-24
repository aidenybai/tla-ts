export type BindingNode =
  | { kind: "function"; length: number }
  | {
      kind: "class";
      length: number;
      methods: Record<string, BindingNode>;
      statics: Record<string, BindingNode>;
    }
  | { kind: "accessor" }
  | { kind: "symbol"; text: string }
  | { kind: "bigint"; text: string }
  | { kind: "undefined" }
  | { kind: "infinity" }
  | { kind: "value"; value: string | number | boolean | null }
  | { kind: "array"; items: BindingNode[] }
  | { kind: "map"; entries: [BindingNode, BindingNode][] }
  | { kind: "typed"; name: string; length: number }
  | { kind: "object"; isBare: boolean; members: Record<string, BindingNode> };

export interface NodeInventory {
  version: string;
  versions: Record<string, string>;
  release: Record<string, string>;
  /** The variables of the build's configuration but its paths and lists of files. */
  variables: Record<string, unknown>;
  arch: string;
  platform: string;
  /** What the functions of the bindings that take nothing and always return the same answer with. */
  results: Record<string, BindingNode>;
  /** The members of bindings and their objects that can't be written, by path, and whether they can be configured. */
  readOnly: Record<string, boolean>;
  bindings: Record<string, Record<string, BindingNode>>;
}
