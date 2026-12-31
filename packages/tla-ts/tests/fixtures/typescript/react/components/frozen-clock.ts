(globalThis as { performance: unknown }).performance = { now: () => 0 };

export {};
