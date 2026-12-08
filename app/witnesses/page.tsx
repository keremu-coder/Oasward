import Panel from "./panel";

// The owner names outside witnesses and gives each a private read-only link.
export const dynamic = "force-dynamic";

export default function Witnesses() {
  return (
    <main style={{ maxWidth: 640, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Outside witnesses</h1>
      <p>A control that the owner can quietly step around does not protect much. Name an outside person, such as your external accountant, your lawyer or a trusted relative. They get a private read-only link that lists every time the owner released a hold, changed an approval rule, added or removed a person, or granted authority. You see when they last looked. If you end the link, they are told.</p>
      <Panel />
    </main>
  );
}
