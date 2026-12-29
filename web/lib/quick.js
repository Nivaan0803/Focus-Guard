/* The ?quick=1 link: one link for everyone, 10 minutes, recording only.
 *
 * Adults get the one-box consent. Under-18s need ?quick=1&consent=full, which
 * keeps the signature and parent signature. */
const params = new URLSearchParams(typeof location === "undefined" ? "" : location.search);

export const QUICK = params.get("quick") === "1";
export const SHORT_CONSENT = params.get("consent") === "short"
  || (QUICK && params.get("consent") !== "full");
export const QUICK_MINUTES = 10;
/* About six questions in ten minutes, each at least a full labelled window
 * (60 s) after the one before. */
export const QUICK_PROBES = { minGap: 70, maxGap: 100, tailGuard: 20 };

/* A new code per sitting, so two people on one laptop are never merged. */
export const newCode = () => `Q${Math.floor(1000 + Math.random() * 9000)}`;
