import Panel from "./panel";

// Exchange rates for dollar and other foreign purchases. Finance records, someone else confirms; only a confirmed rate from the last 14 days is used by the size limits.
export const dynamic = "force-dynamic";

export default function Rates() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Exchange rates</h1>
      <p>
        Orders and payments in dollars or other currencies are judged against the company limits in naira. Finance records today&apos;s rate and says where it came from. A different person confirms it. Without a confirmed rate from the last 14 days, a foreign order or payment cannot be approved.
      </p>
      <Panel />
    </main>
  );
}
