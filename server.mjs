// 零依赖本地预览服务器：支持 npm run dev -- --port <p> --host <h> 参数转发
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("./", import.meta.url)));

function argValue(names, fallback) {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    for (const name of names) {
      if (argv[i] === name && argv[i + 1] && !argv[i + 1].startsWith("-")) return argv[i + 1];
      if (argv[i].startsWith(name + "=")) return argv[i].slice(name.length + 1);
    }
  }
  return fallback;
}

const PORT = Number(argValue(["--port", "-p"], process.env.PORT || 7100));
const HOST = argValue(["--host", "-H"], process.env.HOST || "0.0.0.0");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav"
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://localhost");
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === "/") {
      pathname = "/index.html";
    }
    if (pathname === "/lobby") pathname = "/index.html";
    let filePath = resolve(ROOT, "." + pathname);
    if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    try {
      const st = await stat(filePath);
      if (st.isDirectory()) {
        if (!url.pathname.endsWith("/")) {
          res.writeHead(301, { Location: url.pathname + "/" + (url.search || "") }).end();
          return;
        }
        filePath = join(filePath, "index.html");
      }
    } catch {
      // fallthrough to 404
    }
    const data = await readFile(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[extname(filePath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not Found");
  }
}).listen(PORT, HOST, () => {
  console.log(`Prototypes dev server running at http://localhost:${PORT}/`);
});
