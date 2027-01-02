import { publicPageMetadata } from "@/lib/seo";
import Desk from "./desk";

const DESCRIPTION =
  "Oasward separates payment requests, independent delivery checks and owner approvals to help businesses reduce internal fraud and operational loss. It records control decisions but does not hold or transfer money.";

export const metadata = publicPageMetadata({
  title: "Oasward | Internal Fraud and Payment Control Software",
  description: DESCRIPTION,
  path: "/",
});

export default function Page() {
  return <Desk />;
}
