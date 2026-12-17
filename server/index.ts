import "./env.ts";
import express from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { authMiddleware } from "./auth.ts";
import { api } from "./routes.ts";
import { bootstrap } from "./bootstrap.ts";
import { startScheduler, stopScheduler } from "./scheduler.ts";
import { shutdownBrowser } from "./evidence.ts";

const info = bootstrap();
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "20mb" }));
app.use((req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "same-origin"); res.setHeader("X-Frame-Options", "SAMEORIGIN"); next(); });
// CORS restrito às rotas da extensão de coleta assistida (autenticadas por token pessoal, sem cookies)
app.use("/api/capture", (req, res, next) => {
  const origin = String(req.headers.origin || "");
  if (/^(chrome|moz|safari-web)-extension:\/\//.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") return res.status(204).end();
  }
  next();
});
app.use(authMiddleware);
app.use("/api", api);

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../client/dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

const port = Number(process.env.PORT || 3001);
const server = app.listen(port, () => {
  console.log(`Atalaia em http://localhost:${port} · ${info.municipalities} municípios carregados`);
  if (process.env.DISABLE_SCHEDULER !== "1") startScheduler();
});
const shutdown = () => { stopScheduler(); shutdownBrowser(); server.close(() => process.exit(0)); };
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
