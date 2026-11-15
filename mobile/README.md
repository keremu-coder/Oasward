# Store shells

These are not a submission by themselves.

- `android/` is the Galaxy Store shell. Package `com.oasward.samsung`. It asks for no location, camera, microphone, or payment permission. Set `TWA_HOST` before building. See `docs/store/README.md`.
- `ios/capacitor.config.json` is the start of an iPhone shell, same layout as AmaNaija. Replace the host. A web view alone is what Apple rejects under guideline 4.2. Read that file's store guide before you upload.

Icons are still the site icon. Add the phone launcher images before the first binary, or the stores will refuse the upload for a missing icon.
