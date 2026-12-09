/**
 * Build flavour. The default build is the standalone Fight Lab; `vite build --mode nashmax`
 * (`npm run build:nashmax`) builds the same solver for the NashMax site's Solvers tab: NashMax
 * header and palette, Doto readouts, and no game art (units are lit dot clusters with a
 * monogram instead of portraits). The mode is a compile-time constant, so each build drops
 * the other flavour's branches.
 */
export const NASHMAX = import.meta.env.MODE === "nashmax";
