import View from "./view";

// An outside witness opens a private link here, with no sign-in, to see every time the owner stepped around a control. The company and secret are after the #.
export const metadata = { title: "Outside witness | Oasward", description: "Read-only list of owner-level changes to a company's controls.", referrer: "no-referrer", robots: { index: false, follow: false } };

export default function Witness() {
  return (
    <main style={{ maxWidth: 680, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Outside witness</h1>
      <View />
    </main>
  );
}
