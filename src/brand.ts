/**
 * Build flavour. The default build is the standalone Fight Lab; `vite build --mode nashmax`
 * (`npm run build:nashmax`) builds the same solver for the NashMax site's Solvers tab: NashMax
 * header, palette and Doto readouts, plus Riot's fan-content notice. Units keep their portraits;
 * the lit-dot disc with a monogram is only the fallback when a portrait is missing. The mode is a
 * compile-time constant, so each build drops the other flavour's branches.
 */
export const NASHMAX = import.meta.env.MODE === "nashmax";
