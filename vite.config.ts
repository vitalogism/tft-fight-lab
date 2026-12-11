import { createReadStream, existsSync, rmSync, statSync } from "node:fs";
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

/**
 * `--mode nashmax`: the positioning solver for the NashMax site's Solvers tab. It builds into
 * the site's checkout (`../nashmax-site/docs/solvers`, or NASHMAX_OUT) and takes the site's head
 * tags. The augment icons are left out: nothing in the solver draws them.
 */
function nashmaxSite(outDir: string): Plugin {
  return {
    name: "nashmax-site",
    transformIndexHtml(html) {
      return html
        .replace(/<meta name="theme-color"[^>]*>/, '<meta name="theme-color" content="#140c2e" />')
        .replace(/<meta\s+name="description"[\s\S]*?\/>/, '<meta name="description" content="Simulate any Teamfight Tactics fight in your browser, then let the solver find the positioning, item swaps and upgrades that would have won it." />')
        .replace(/<meta property="og:title"[^>]*>/, '<meta property="og:title" content="Positioning solver · NashMax" />')
        .replace(/<meta property="og:description"[^>]*>/, '<meta property="og:description" content="Find the positioning that wins the fight." />')
        .replace(/<link\s+rel="icon"[\s\S]*?\/>/, '<link rel="icon" type="image/svg+xml" href="../favicon.svg" />\n    <link rel="apple-touch-icon" href="../apple-touch-icon.png" />')
        .replace(/<title>[^<]*<\/title>/, "<title>Positioning solver · NashMax</title>")
        // The site's public settings (feedBase for live fights) and Vercel Web Analytics load before the app.
        .replace(
          /(\s*)<script type="module"/,
          '$1<script src="../assets/config.js"></script>$1<script>window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments);};</script>$1<script defer src="/_vercel/insights/script.js"></script>$1<script type="module"',
        );
    },
    closeBundle() {
      rmSync(join(outDir, "icons", "augments"), { recursive: true, force: true });
    },
  };
}

export default defineConfig(({ mode }) => {
  const nashmax = mode === "nashmax";
  const outDir = nashmax ? resolve(process.env.NASHMAX_OUT ?? resolve(here, "../nashmax-site/docs/solvers")) : "dist";
  return {
    // Relative base: the same `dist/` works under a sub-path (GitHub Pages) and at a
    // domain root (Vercel, Cloudflare Pages).
    base: "./",
    plugins: [react(), devRuntimeData(), ...(nashmax ? [nashmaxSite(outDir)] : [])],
    resolve: {
      alias: { "@brand/theme.css": resolve(here, nashmax ? "src/styles/nashmax.css" : "src/styles/fightlab.css") },
    },
    worker: { format: "es" },
    build: { target: "es2022", chunkSizeWarningLimit: 900, outDir, emptyOutDir: true },
    server: { port: 5191 },
    preview: { port: 4191 },
  };
});
