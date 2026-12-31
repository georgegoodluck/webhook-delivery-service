import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts", "src/migrate.ts", "src/create-workspace.ts"],
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  outExtension: { ".js": ".mjs" },
  sourcemap: true,
  // Some dependencies are CommonJS and call require() for Node built-ins.
  banner: {
    js: 'import{createRequire}from"node:module";const require=createRequire(import.meta.url);',
  },
  external: ["pg-native"],
});
