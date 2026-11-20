import Panel from "./panel";

// Fuel. Fuel is handed out through a stock request (three different people). Here the person who holds the vehicle or generator confirms
// it arrived, with the meter reading. Owners, directors, finance and auditors also see what deserves a second look.
export const dynamic = "force-dynamic";

export default function Fuel() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Fuel</h1>
      <p>
        Fuel is not finished when it leaves the store. The person holding the vehicle or generator confirms it arrived and writes the meter reading. The person who handed it out cannot confirm it.
      </p>
      <Panel />
    </main>
  );
}
