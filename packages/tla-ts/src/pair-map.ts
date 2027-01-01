export class PairMap<First, Second, Value> {
  private readonly table = new Map<First, Map<Second, Value>>();

  get(first: First, second: Second): Value | undefined {
    return this.table.get(first)?.get(second);
  }

  set(first: First, second: Second, value: Value) {
    const row = this.table.get(first);
    if (row === undefined) this.table.set(first, new Map([[second, value]]));
    else row.set(second, value);
  }
}

export class PairSet<First, Second> {
  private readonly table = new Map<First, Set<Second>>();

  has(first: First, second: Second): boolean {
    return this.table.get(first)?.has(second) === true;
  }

  add(first: First, second: Second) {
    const row = this.table.get(first);
    if (row === undefined) this.table.set(first, new Set([second]));
    else row.add(second);
  }

  delete(first: First, second: Second) {
    this.table.get(first)?.delete(second);
  }
}
