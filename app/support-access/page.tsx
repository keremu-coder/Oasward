import Panel from "./panel";

// Owner page: give Oasward support a limited, time-limited permission, see what was given, and end it.
export const dynamic = "force-dynamic";

export default function SupportAccess() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Help from Oasward support</h1>
      <p>
        Oasward support cannot see your payments, names or amounts. You can give support a limited permission for a short time. It ends by itself, you can end it at any moment, and every time support uses it, it is written to your record.
      </p>
      <p>
        <b>Not built yet:</b> the support screen that staff would use. For now, giving permission only records it. Nothing more is opened.
      </p>
      <Panel />
    </main>
  );
}
