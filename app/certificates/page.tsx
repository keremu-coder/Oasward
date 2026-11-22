import Panel from "./panel";

// Mill certificates for steel and pipe, from the delivery to the job.
export const dynamic = "force-dynamic";

export default function Certificates() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Material certificates</h1>
      <p>
        For steel plate, pipe and anything else that must come with a mill certificate. Mark the item as needing one. Record the certificate against the delivery, with its document checked by a different person. Then attach it to the stock that is handed out. One certificate can never cover more material than it was issued for, and a marked item is not handed out until its certificates cover the whole quantity.
      </p>
      <Panel />
    </main>
  );
}
