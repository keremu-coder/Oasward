const SHELL = "mavren-shell-v12";
const PAGES = "mavren-pages-v12";
const DATA = "mavren-data-v12";
const ROUTES = [
  "/", "/about", "/approval-limit", "/assets", "/certificates", "/core-check", "/crews", "/delete-account", "/detection-quality", "/fuel", "/held-payments", "/hires", "/investigations", "/morning", "/orders",
  "/payables", "/payroll", "/phases", "/platform-support", "/practice", "/privacy", "/procurement", "/projects", "/purchasing", "/rates", "/register", "/screen", "/security", "/spot-checks", "/stock", "/tip", "/tips", "/witness", "/witnesses",
  "/supplier-watch", "/suppliers", "/support", "/support-access", "/terms", "/trips",
];
const keep = new Set([SHELL, PAGES, DATA]);

// Company figures read through the core screens are kept for offline reading, the same way the pages are, and wiped when anyone signs in or out.
function isCoreRead(request, url) {
  return request.method === "GET" && url.pathname.startsWith("/api/core/");
}
async function wipe() {
  await Promise.all([caches.delete(PAGES), caches.delete(DATA)]);
}

// Pages hold company figures. They are kept for offline reading and wiped on sign-out.
function isPage(request, url) {
  return request.mode === "navigate" || request.headers.get("RSC") === "1" || url.searchParams.has("_rsc");
}

function listed(html) {
  const urls = new Set(["/", "/manifest.webmanifest"]);
  for (const match of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    const url = match[1];
    if (!url.startsWith("/api/") && !url.startsWith("/_next/data/")) urls.add(url.split("?")[0]);
  }
  return [...urls];
}

async function warm(cache) {
  const res = await fetch("/");
  if (res.ok) await cache.put("/", res.clone());
  // Each screen has script and style files of its own. Saving only the page would let it open with no signal but not respond to a tap,
  // so the files every screen asks for are saved with it.
  const more = new Set();
  await Promise.all(
    ROUTES.filter((r) => r !== "/").map(async (route) => {
      try {
        const page = await fetch(route, { credentials: "same-origin" });
        // Only a real page is kept. A sign-in redirect or an error is not.
        if (page.ok && !page.redirected) {
          const text = await page.clone().text();
          await (await caches.open(PAGES)).put(route, page);
          for (const url of listed(text)) if (url.startsWith("/_next/static/")) more.add(url);
        }
      } catch {
        /* a route that is not reachable now is fetched when it is first opened */
      }
    }),
  );
  const html = await res.text();
  for (const url of listed(html)) more.add(url);
  await Promise.all(
    [...more].map(async (url) => {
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
    caches.keys().then((keys) => Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "clear-pages") event.waitUntil(wipe());
  if (event.data === "skip-waiting") self.skipWaiting();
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
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // The worker file itself must always come from the network. A saved copy would refuse every later fix.
  if (url.pathname === "/sw.js") return;
  // Signing in or out changes whose figures are saved here. The saved copies of the last person are wiped.
  if (request.method !== "GET" && url.pathname.startsWith("/api/enter")) {
    event.respondWith(fetch(request).then(async (res) => { if (res.ok) await wipe(); return res; }));
    return;
  }
  if (isCoreRead(request, url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(DATA);
        try {
          const res = await fetch(request);
          if (res.ok) cache.put(request, res.clone()).catch(() => undefined);
          return res;
        } catch {
          const saved = await cache.match(request);
          if (saved) return saved;
          return new Response(JSON.stringify({ error: "No signal, and this screen is not saved on the device yet. Open it once with signal." }), { status: 503, headers: { "content-type": "application/json" } });
        }
      })(),
    );
    return;
  }
  if (request.method !== "GET") return;
  if (url.pathname.startsWith("/api/")) return;
  const page = isPage(request, url);
  event.respondWith(
    (async () => {
      const cache = await caches.open(page ? PAGES : SHELL);
      const hit = (await cache.match(request)) || (page ? await cache.match(url.pathname) : undefined);
      const fresh = fetch(request)
        .then((res) => {
          if (res.ok && !res.redirected) cache.put(request, res.clone()).catch(() => undefined);
          return res;
        })
        .catch(() => null);
      // A saved page is used only when the network does not answer. Serving it while online loads script files the new version has already deleted, and the phone shows a blank error.
      if (page) {
        const res = await fresh;
        if (res) return res;
        if (hit) return hit;
      } else if (hit) {
        event.waitUntil(fresh);
        return hit;
      } else {
        const res = await fresh;
        if (res) return res;
      }
      if (request.mode === "navigate") {
        const home = await (await caches.open(SHELL)).match("/");
        if (home) return home;
      }
      return new Response("This screen is not saved on the device yet. Open it once with signal.", { status: 503, headers: { "content-type": "text/plain" } });
    })(),
  );
});
