// Bundles the browser code into public/assets (served as static files).
import { build } from "esbuild";

await build({
  entryPoints: { cashier: "src/client/entry-cashier.ts", admin: "src/client/entry-admin.ts" },
  outdir: "public/assets",
  bundle: true,
  format: "esm",
  target: ["es2022", "safari16"],
  minify: true,
  sourcemap: true,
  logLevel: "info",
});
