import Link from "next/link";
import { publicPageMetadata } from "@/lib/seo";
import { certificateKey } from "@/lib/cert";
import { BRAND } from "@/lib/brand";
import { LegalLinks } from "../legal";
import { CheckCertificate } from "./check";

export const dynamic = "force-dynamic";

export const metadata = publicPageMetadata({
  title: "Security certificate | Oasward",
  description: "Verify an Oasward company-history certificate using the public verification key.",
  path: "/security",
});

export default function Security() {
  let key = "";
  let missing = "";
  try {
    key = certificateKey();
  } catch (error) {
    missing = error instanceof Error ? error.message : "This server has no signing key.";
  }
  return (
    <main className="paper-page">
      <header className="reg-top">
        <p className="mark">{BRAND}</p>
        <Link href="/" className="reg-back">Back</Link>
      </header>
      <h1>Security certificate</h1>
      <p>Sign in as the owner, then issue the certificate on this page. It names the company, the time, and whether every line of the history matches the one before it. This server signs it.</p>
      <p>Match the public key on the certificate with the key below. Then check the signature. If either one fails, the paper was changed, or it was not signed here. Anyone can paste a certificate and check it without signing in.</p>
      {key ? <p className="notice" style={{ wordBreak: "break-all" }}>{key}</p> : <p className="notice">{missing}</p>}
      <CheckCertificate />
      <p className="muted">The padlock on this site is the host's certificate. The certificate above is this server's signature on one book. An outside auditor has not signed this key. The book report is a different paper: the company signs that with a key this server does not keep.</p>

      <h2>Outside auditor</h2>
      <p className="notice">Empty on purpose. When an independent auditor issues a statement about this book, it will be linked here. Until then this slot stays blank. Do not invent one.</p>

      <LegalLinks />
    </main>
  );
}
