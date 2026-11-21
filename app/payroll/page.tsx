import Panel from "./panel";

// Workers and payroll. A worker is paid only after a different person met them in person and an accepted photo or sheet proves it, renewed every year.
// Pay changes and payroll runs are decided by an owner or director who did not ask for or prepare them. No money moves here.
export const dynamic = "force-dynamic";

export default function Payroll() {
  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: "0 16px", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 22 }}>Workers and payroll</h1>
      <p>
        Nobody is paid until someone else has met them in person. That confirmation lasts a year. Pay changes and each month&apos;s payroll are approved by an owner or director who did not ask for them. Paying out comes later with the bank connection.
      </p>
      <Panel />
    </main>
  );
}
