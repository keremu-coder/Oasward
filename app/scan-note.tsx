// Shows why a file cannot be opened or accepted yet. Nothing is shown for a file that passed its scan or has no stored file.
const WORDS: Record<string, string> = {
  pending: "Waiting for a virus scan. It cannot be opened or accepted yet.",
  failed: "The virus scan did not finish. It cannot be opened or accepted until it is scanned again.",
  infected: "A virus scanner found a threat. It is kept aside and cannot be opened.",
  legacy_unscanned: "Stored before scanning began. It must be scanned before it can be opened.",
};

export default function ScanNote({ scan }: { scan?: string }) {
  const text = scan ? WORDS[scan] : undefined;
  return text ? <div role="note"><b>Quarantined.</b> {text}</div> : null;
}
