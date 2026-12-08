import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const here = dirname(fileURLToPath(import.meta.url));

const MIME: Record<string, string> = {
  ".json": "application/json",
  ".webp": "image/webp",
  ".png": "image/png",
};

/**
 * Dev / preview convenience only. The shipped runtime data lives in `public/data` and
 * `public/icons`; when a checkout does not have them yet, serve the repo's own Set 19
 * schema (and, if FIGHT_LAB_DEV_ICONS points at an icon folder, its portraits; if
 * FIGHT_LAB_DEV_DATA points at a folder, its `*.json` files under `/data/`) so the studio
 * can be opened locally. Nothing here affects `vite build` output.
 */
function devRuntimeData(): Plugin {
  const repoSchema = resolve(here, "../../data/set19_schema.json");
  const iconRoot = process.env.FIGHT_LAB_DEV_ICONS ? resolve(process.env.FIGHT_LAB_DEV_ICONS) : null;

  const dataRoot = process.env.FIGHT_LAB_DEV_DATA ? resolve(process.env.FIGHT_LAB_DEV_DATA) : null;

  const lookup = (pathname: string): string | null => {
    if (existsSync(join(here, "public", pathname))) return null;
    if (dataRoot && /^\/data\/[\w.-]+\.json$/.test(pathname)) {
      const override = join(dataRoot, pathname.slice("/data/".length));
      if (existsSync(override)) return override;
    }
    if (pathname === "/data/set19_schema.json") return existsSync(repoSchema) ? repoSchema : null;
    if (iconRoot && pathname.startsWith("/icons/")) {
      const rel = normalize(pathname.slice("/icons/".length));
      if (rel.startsWith("..")) return null;
      const exact = join(iconRoot, rel);
      if (existsSync(exact)) return exact;
      const png = exact.replace(/\.webp$/, ".png");
      if (existsSync(png)) return png;
    }
    return null;
  };

  type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

  const attach = (use: (fn: Handler) => void) => {
    use((req, res, next) => {
      const pathname = decodeURIComponent((req.url ?? "").split("?")[0]);
      const file = lookup(pathname);
      if (!file) return next();
      res.setHeader("Content-Type", MIME[extname(file)] ?? "application/octet-stream");
      res.setHeader("Content-Length", statSync(file).size);
      createReadStream(file).pipe(res);
    });
  };

  return {
    name: "fight-lab-dev-runtime-data",
    configureServer(server) {
      attach((fn) => server.middlewares.use(fn));
    },
    configurePreviewServer(server) {
      attach((fn) => server.middlewares.use(fn));
    },
  };
}

export default defineConfig({
  // Relative base: the same `dist/` works under a sub-path (GitHub Pages) and at a
  // domain root (Vercel, Cloudflare Pages).
  base: "./",
  plugins: [react(), devRuntimeData()],
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 900 },
  server: { port: 5191 },
  preview: { port: 4191 },
});
