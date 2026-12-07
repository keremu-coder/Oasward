import Form from "./form";

// Anyone holding a company's private tip link sends a tip here, with no sign-in. The company and the secret are after the # of the link, so no server sees them.
export const metadata = { title: "Send a tip | Oasward", description: "Tell the company about theft or fraud without giving your name.", referrer: "no-referrer", robots: { index: false, follow: false } };

export default function Tip() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Send a tip</h1>
      <p>Tell the company about theft, fake suppliers, ghost workers or anything else that does not look right. You do not sign in and you do not give your name. Oasward keeps the date and your words, nothing else about you.</p>
      <p><b>Describe what happened to money or goods. Do not name or accuse a person.</b> Say what, where and roughly when, such as the supplier, the amount or the delivery. Whoever reads it checks the company&apos;s records. A tip is only a lead and is never treated as proof, and a made-up tip meant to harm someone will be found out when the records are checked, and closed as unfounded.</p>
      <p style={{ fontSize: 13 }}>Be honest with yourself about this: your own words can still point to you. If only a few people know a fact, leave that detail out. The company&apos;s owner and auditor read tips. Do not use this for an emergency.</p>
      <Form />
    </main>
  );
}
