import { BRAND } from "@/lib/brand";
import { AboutBody } from "./about/body";
import Desk from "./desk";

export default function Page() {
  return (
    <>
      <Desk />
      {/* For a visitor or a crawler that does not run scripts, who would otherwise read only the opening screen. */}
      <noscript>
        <section className="paper-page">
          <h1>{BRAND}: internal fraud and payment control software</h1>
          <AboutBody />
        </section>
      </noscript>
    </>
  );
}
