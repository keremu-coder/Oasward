import assert from "node:assert/strict";
import { test } from "node:test";
import { publicPageMetadata } from "./seo";

test("public page metadata uses its own canonical and Open Graph URL on oasward.com", () => {
  const metadata = publicPageMetadata({
    title: "About | Oasward",
    description: "About Oasward.",
    path: "/about",
  });

  assert.equal(metadata.alternates?.canonical, "https://oasward.com/about");
  assert.equal(String(metadata.openGraph?.url), "https://oasward.com/about");
  assert.equal(metadata.twitter?.card, "summary_large_image");
  assert.equal(JSON.stringify(metadata).includes(".vercel.app"), false);
});

test("the homepage canonical resolves to the owned root domain", () => {
  const metadata = publicPageMetadata({
    title: "Oasward | Internal Fraud and Payment Control Software",
    description: "Oasward controls business payment decisions.",
    path: "/",
  });

  assert.equal(metadata.alternates?.canonical, "https://oasward.com/");
  assert.equal(String(metadata.openGraph?.url), "https://oasward.com/");
});
