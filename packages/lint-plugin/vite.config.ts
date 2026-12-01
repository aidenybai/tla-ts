import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    clean: true,
    entry: "./src/index.ts",
    fixedExtension: false,
    format: "esm",
    outDir: "./dist",
    platform: "node",
  },
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
