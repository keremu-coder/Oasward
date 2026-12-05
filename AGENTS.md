# Architecture rules

- Customer-consent mode must never permit install administration to replace a customer CEO identity; otherwise denied book access can be bypassed through credential takeover.
- Strip database URL TLS and host overrides before constructing clients; the driver must enforce the same certificate policy the application checked.
