import Panel from "./panel";

// The asset register. Each asset has one holder; custody changes only when the new holder accepts; a physical check needs evidence
// from someone else and is done by someone who is not the holder; disposal is decided by people who are not the holder, the requester or the evidence supplier.
export const dynamic = "force-dynamic";

export default function Assets() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Assets</h1>
      <p>
        Who holds what, and where it is. An asset cannot be pushed onto someone: they must accept it. It is checked in person by someone who does not hold it, and it is written off only with evidence and a decision by someone else.
      </p>
      <Panel />
    </main>
  );
}
