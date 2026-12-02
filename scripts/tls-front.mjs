// A tiny https front for the screen test: the app insists on an https address in production mode, so the test reaches it through this self-signed front.
import { createServer } from "node:https";
import { request } from "node:http";
import { readFileSync } from "node:fs";
const options = { key: readFileSync(process.env.TLS_KEY), cert: readFileSync(process.env.TLS_CERT) };
createServer(options, (req, res) => {
  const upstream = request({ host: "127.0.0.1", port: 3000, method: req.method, path: req.url, headers: req.headers }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(res);
  });
  upstream.on("error", () => { res.statusCode = 502; res.end(); });
  req.pipe(upstream);
}).listen(3443, () => console.log("https front on 3443"));
