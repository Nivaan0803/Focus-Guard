/* The default session: 20 minutes, recording only.
 *
 * Adults get the one-box consent. Under-18s press "I'm under 18", which keeps
 * the signature and the parent's signature. */
const params = new URLSearchParams(typeof location === "undefined" ? "" : location.search);

// Every link, including ones already sent out, opens the 20-minute session.
// ?quick=0 brings back the longer protocol.
export const QUICK = params.get("quick") !== "0";
export const SHORT_CONSENT = params.get("consent") === "short"
  || (QUICK && params.get("consent") !== "full");
export const QUICK_MINUTES = 20;
/* About thirteen questions in twenty minutes, each at least a full labelled window
 * (60 s) after the one before. */
export const QUICK_PROBES = { minGap: 70, maxGap: 100, tailGuard: 20 };

/* A new code per sitting, so two people on one laptop are never merged. */
export const newCode = () => `Q${Math.floor(1000 + Math.random() * 9000)}`;
