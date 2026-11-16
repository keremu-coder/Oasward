const SHELL = "mavren-shell-v5";

function listed(html) {
  const urls = new Set(["/", "/manifest.webmanifest", "/sw.js"]);
  for (const match of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    const url = match[1];
    if (!url.startsWith("/api/") && !url.startsWith("/_next/data/")) urls.add(url.split("?")[0]);
  }
  return [...urls];
}

async function warm(cache) {
  const res = await fetch("/");
  if (res.ok) await cache.put("/", res.clone());
  const html = await res.text();
  await Promise.all(
    listed(html).map(async (url) => {
      try {
        const file = await fetch(url);
        if (file.ok) await cache.put(url, file);
      } catch {
        /* one missing file must not drop the rest */
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then(warm));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== SHELL).map((key) => caches.delete(key)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("push", (event) => {
  event.waitUntil(
    self.registration.showNotification("Oasward", {
      body: "A red bill needs you. Open Oasward. The amount is not in this message.",
      data: { url: "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const open = windows.find((client) => "focus" in client);
    if (open) return open.focus();
    return self.clients.openWindow("/");
  }));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== "GET") return;
  if (url.pathname.startsWith("/api/")) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(SHELL);
      const hit = await cache.match(event.request);
      const fresh = fetch(event.request)
        .then((res) => {
          if (res.ok) cache.put(event.request, res.clone()).catch(() => undefined);
          return res;
        })
        .catch(() => null);
      if (hit) {
        event.waitUntil(fresh);
        return hit;
      }
      const res = await fresh;
      if (res) return res;
      if (event.request.mode === "navigate") {
        const home = await cache.match("/");
        if (home) return home;
      }
      return new Response("Offline", { status: 503, headers: { "content-type": "text/plain" } });
    })(),
  );
});
