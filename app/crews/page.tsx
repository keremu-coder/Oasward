import Panel from "./panel";

// Casual and daily-paid labour: workers met in person, and the day's crew sheet.
export const dynamic = "force-dynamic";

export default function Crews() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Casual labour</h1>
      <p>
        Welders, riggers and labourers paid by the day. Each one is added by one person and confirmed in person by a different person with a photo or signed sheet that a third person accepts. The confirmation lasts 90 days. Each day the site submits a crew sheet. An owner, director or finance person who did not submit it approves it, and only then is the cost charged to the project. A worker can be on one sheet per day. No money moves here.
      </p>
      <Panel />
    </main>
  );
}
