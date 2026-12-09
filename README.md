# TFT Set 19 Fight Lab

Interactive Teamfight Tactics **Set 19 (Patch 19.1c)** combat simulator and counterfactual positioning lab — running **100% in your browser** via our exact Rust combat engine compiled to WebAssembly.

## What You Can Do
- **Simulate Any Fight (`96` symmetric trials + tick-by-tick replay):** Drag and drop units on the 8×7 hex board, edit star levels, items, augments, and traits, and watch animated combat replays with live damage/cast/kill breakdowns.
- **Find What Could Have Won:** Run the browser-side Rust counterfactual optimizer to test board mirrors, frontline/carry swaps, single-hex moves, item transfers, and star upgrades — hover any card to preview exact move arrows on the board, then apply and re-simulate.
- **Import Screenshots or VOD Clips (Local CV — Zero Uploads):** Drop a board screenshot or video clip, scrub to the fight frame, align the 4-corner hex grid (or use Auto-Fit), review detected units/stars/items, and send straight to the simulator.
- **35 Pro VOD Fight Presets:** Load real Stage 5–6 high-elo fights with direct Twitch VOD timestamps to test whether alternative positioning could have flipped the round.
- **Share & Export:** Share exact matchups via compact URL hash or export animated GIF replays directly from the browser.

## NashMax Build
`npm run build:nashmax` builds the same solver for the NashMax site's Solvers tab: the NashMax header, palette and type, and no game art (units are lit dot clusters with a monogram). It writes into `../nashmax-site/docs/solvers` (override with `NASHMAX_OUT`) and leaves the icons out. `npm run dev:nashmax` previews it. The standalone build is unchanged.

## Local Development
```bash
npm ci
npm run dev
```

## Production Build
```bash
npm run typecheck
npm run build
```
The built `dist/` bundle uses relative paths (`base: "./"`), so it deploys cleanly to GitHub Pages subpaths, Vercel, or Cloudflare Pages with zero backend.
