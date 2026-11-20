import Panel from "./panel";

// Trips and waybills. Four different people: the one who plans, the one who loads and seals, the driver who accepts the load by repeating the seal number,
// and the one who receives it. A short delivery or a broken seal needs a written reason, and owners see what deserves a second look.
export const dynamic = "force-dynamic";

export default function Trips() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Trips</h1>
      <p>
        Goods on the road. One person plans, a second loads and seals, the driver accepts by repeating the seal number, and a fourth receives at the other end. Vehicles are the assets registered with the category &quot;vehicle&quot;.
      </p>
      <Panel />
    </main>
  );
}
