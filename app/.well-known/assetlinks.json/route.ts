// Filled after the Samsung (or Play) signing key exists. Until then the list is empty,
// so a review is not pointed at a fingerprint we invented.
export function GET() {
  const raw = process.env.OASWARD_ANDROID_SHA256 || process.env.ANDROID_SHA256 || "";
  const fingerprints = raw.split(",").map((item) => item.trim()).filter(Boolean);
  const body = fingerprints.length === 0 ? [] : [{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: "com.oasward.samsung",
      sha256_cert_fingerprints: fingerprints,
    },
  }];
  return Response.json(body);
}
