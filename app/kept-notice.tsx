// A message that must still be there after the screen changes (for example: the first device was registered, but its spare code could not be
// confirmed as used up). It stays until the person says they have read it. It is on the page, not a pop-up, so a phone cannot swallow it.
export function KeptNotice({ message, onDone }: { message: string | null; onDone: () => void }) {
  if (!message) return null;
  return (
    <p className="notice" role="alert">
      <span>{message}</span>
      <button type="button" onClick={onDone}>
        I have read this
      </button>
    </p>
  );
}
