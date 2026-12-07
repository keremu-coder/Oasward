import Panel from "./panel";

// A statement screen that runs in the reader's own browser. The file is read on this device and is never sent anywhere.
export const metadata = { title: "Statement screen | Oasward", description: "Drop in a bank statement and see what deserves a second look. Nothing leaves your device." };

export default function Screen() {
  return (
    <main style={{ maxWidth: 640, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Statement screen</h1>
      <p>Bring in a bank statement and see which payments deserve a second look. It needs no sign-in and no link to your bank. The file is read on this device and is not sent to Oasward or anyone else.</p>
      <Panel />
    </main>
  );
}
