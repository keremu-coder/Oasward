// What the held-payments screen says about the payment freeze. Kept apart from the panel so every state can be tested without a browser.
export type HeldFreezeView = { state: "ON" | "OFF" | "MISMATCH" | "UNKNOWN" | "NOT_INSTALLED" | "NOT_USED"; releaseAllowed: boolean };

const SENT = "Money already sent to the bank is not called back, and the bank itself is not frozen.";

/** Returns the notice to show, or null only when the freeze is established as OFF. Before the first answer (null) it says the freeze is being checked. */
export function freezeNotice(freeze: HeldFreezeView | null): { title: string; text: string } | null {
  if (!freeze) return { title: "Checking the payment freeze.", text: "Releases stay blocked until it is known." };
  switch (freeze.state) {
    case "OFF": return null;
    case "ON": return { title: "Payments are frozen.", text: `A held payment cannot be released until you lift the payment freeze on Home. You can still reject one. ${SENT}` };
    case "MISMATCH": return { title: "The payment freeze does not match.", text: "It is set in one place and not the other, so releases are blocked. Open Home and use the freeze control to freeze or lift everywhere. You can still reject one." };
    case "UNKNOWN": return { title: "Could not check the payment freeze.", text: "Releases are blocked until it can be checked. Try again in a moment. You can still reject one." };
    case "NOT_INSTALLED": return { title: "The database payment freeze is not installed yet.", text: "Releases are blocked here until it is. You can still reject one." };
    case "NOT_USED": return freeze.releaseAllowed
      ? { title: "Only the bill-book freeze is checked here.", text: "The database freeze is not checked for this company, so the database may still refuse a release." }
      : { title: "Payments are frozen.", text: `The bill-book payment freeze is on, so releases are blocked. Lift it on Home. You can still reject one. ${SENT}` };
  }
}

/** Whether the release buttons may be offered. The server decides again; this only avoids offering what will be refused. */
export const canOfferRelease = (freeze: HeldFreezeView | null) => Boolean(freeze && freeze.releaseAllowed);
