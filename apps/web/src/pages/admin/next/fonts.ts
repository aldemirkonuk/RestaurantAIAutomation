/**
 * Fraunces — the house serif (the "Good evening / before service" voice).
 *
 * Fraunces is self-hosted (src/styles/mudavym.css @font-face, files under
 * /fonts; decision 0149 row 9). This page used to inject a Google Fonts
 * stylesheet itself; that runtime fetch is gone (BC-03).
 */

export const SERIF = '"Fraunces", Georgia, "Times New Roman", serif';

/** Fraunces is self-hosted (mudavym.css @font-face, decision 0149 row 9); nothing is fetched here. Kept so callers need no change. */
export function ensureFraunces(): void {}
