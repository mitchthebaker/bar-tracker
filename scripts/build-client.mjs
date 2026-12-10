// Bundles the browser code and Tailwind CSS into public/assets (served as static files).
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { build } from "esbuild";

const outdir = "public/assets";
rmSync(outdir, { recursive: true, force: true });

await build({
  entryPoints: { cashier: "src/client/entry-cashier.tsx", admin: "src/client/entry-admin.tsx" },
  outdir,
  bundle: true,
  // Both pages share React and the UI components through one cached chunk.
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  format: "esm",
  // Tailwind v4's CSS needs Safari 16.4+.
  target: ["es2022", "safari16.4"],
  // JSX settings and the "@/..." path alias.
  tsconfig: "tsconfig.client.json",
  minify: true,
  sourcemap: true,
  logLevel: "info",
});

execFileSync(
  "pnpm",
  ["exec", "tailwindcss", "--input", "src/client/styles.css", "--output", `${outdir}/styles.css`, "--minify"],
  { stdio: "inherit" },
);
