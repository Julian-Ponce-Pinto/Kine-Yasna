// Servidor de la app "Ejercicio Terapéutico y Kinesioterapia".
// Guarda usuarios, historial y pautas en PostgreSQL (variable DATABASE_URL).
// Sin DATABASE_URL usa un archivo local data.json (solo para pruebas en tu computador).
const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const COLS = ["patients", "log", "programs", "progex"];
const app = express();
app.disable("x-powered-by");

/* ---------- almacenamiento ---------- */
let store;
if (process.env.DATABASE_URL) {
  const { Pool } = require("pg");
  const local = /localhost|127\.0\.0\.1|\.internal|dpg-[a-z0-9]+-a(?![.\w])/.test(process.env.DATABASE_URL);
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSL === "off" || local ? false : { rejectUnauthorized: false },
  });
  store = {
    kind: "postgres",
    async init() {
      await pool.query(`CREATE TABLE IF NOT EXISTS docs(
        col text NOT NULL, id text NOT NULL, data jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(col,id))`);
      await pool.query(`CREATE TABLE IF NOT EXISTS images(
        id text PRIMARY KEY, mime text NOT NULL, bytes bytea NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now())`);
    },
    async all() {
      const r = await pool.query("SELECT col,data FROM docs");
      const out = Object.fromEntries(COLS.map((c) => [c, []]));
      for (const row of r.rows) if (out[row.col]) out[row.col].push(row.data);
      return out;
    },
    async put(col, id, data) {
      await pool.query(
        `INSERT INTO docs(col,id,data) VALUES($1,$2,$3)
         ON CONFLICT(col,id) DO UPDATE SET data=EXCLUDED.data, updated_at=now()`,
        [col, id, data]
      );
    },
    async del(col, id) { await pool.query("DELETE FROM docs WHERE col=$1 AND id=$2", [col, id]); },
    async putImg(id, mime, bytes) { await pool.query("INSERT INTO images(id,mime,bytes) VALUES($1,$2,$3)", [id, mime, bytes]); },
    async getImg(id) { const r = await pool.query("SELECT mime,bytes FROM images WHERE id=$1", [id]); return r.rows[0] || null; },
    async delImg(id) { await pool.query("DELETE FROM images WHERE id=$1", [id]); },
  };
} else {
  const file = path.join(__dirname, "data.json");
  const imgDir = path.join(__dirname, "data-images");
  let db = { docs: {}, };
  const save = () => fs.writeFileSync(file, JSON.stringify(db));
  store = {
    kind: "archivo local (solo pruebas)",
    async init() {
      if (fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const c of COLS) db.docs[c] = db.docs[c] || {};
      fs.mkdirSync(imgDir, { recursive: true });
    },
    async all() { return Object.fromEntries(COLS.map((c) => [c, Object.values(db.docs[c])])); },
    async put(col, id, data) { db.docs[col][id] = data; save(); },
    async del(col, id) { delete db.docs[col][id]; save(); },
    async putImg(id, mime, bytes) { fs.writeFileSync(path.join(imgDir, id), bytes); fs.writeFileSync(path.join(imgDir, id + ".type"), mime); },
    async getImg(id) {
      const f = path.join(imgDir, id);
      if (!fs.existsSync(f)) return null;
      return { mime: fs.readFileSync(f + ".type", "utf8"), bytes: fs.readFileSync(f) };
    },
    async delImg(id) { for (const f of [id, id + ".type"]) fs.rmSync(path.join(imgDir, f), { force: true }); },
  };
}

/* ---------- API ---------- */
const okId = (s) => typeof s === "string" && /^[\w-]{1,80}$/.test(s);
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: "Error del servidor" }); });

app.get("/api/all", wrap(async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await store.all());
}));

app.put("/api/:col/:id", express.json({ limit: "4mb" }), wrap(async (req, res) => {
  const { col, id } = req.params;
  if (!COLS.includes(col) || !okId(id) || !req.body || typeof req.body !== "object") return res.status(400).json({ error: "Datos no válidos" });
  await store.put(col, id, { ...req.body, id });
  res.json({ ok: true });
}));

app.delete("/api/:col/:id", wrap(async (req, res) => {
  const { col, id } = req.params;
  if (!COLS.includes(col) || !okId(id)) return res.status(400).json({ error: "Datos no válidos" });
  await store.del(col, id);
  res.json({ ok: true });
}));

app.post("/api/images", express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "10mb" }), wrap(async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "Imagen no válida" });
  const id = crypto.randomBytes(12).toString("hex");
  await store.putImg(id, req.get("content-type"), req.body);
  res.json({ id, url: "/img/" + id });
}));

app.get("/img/:id", wrap(async (req, res) => {
  if (!okId(req.params.id)) return res.sendStatus(404);
  const img = await store.getImg(req.params.id);
  if (!img) return res.sendStatus(404);
  res.set("Content-Type", img.mime).set("Cache-Control", "public, max-age=31536000, immutable").send(img.bytes);
}));

app.delete("/img/:id", wrap(async (req, res) => {
  if (!okId(req.params.id)) return res.sendStatus(400);
  await store.delImg(req.params.id);
  res.json({ ok: true });
}));

// Respaldo completo (usuarios, historial y pautas) en un archivo JSON
app.get("/api/export", wrap(async (req, res) => {
  const d = new Date();
  const stamp = d.toISOString().slice(0, 10);
  res.set("Content-Disposition", `attachment; filename="respaldo-ejercicios-${stamp}.json"`);
  res.json({ exportedAt: d.toISOString(), ...(await store.all()) });
}));

app.get("/healthz", (req, res) => res.send("ok"));
app.use(express.static(path.join(__dirname, "public"), { maxAge: 0 }));

store.init().then(() => {
  app.listen(PORT, () => console.log(`App lista en http://localhost:${PORT} · datos en ${store.kind}`));
}).catch((e) => { console.error("No se pudo iniciar la base de datos:", e); process.exit(1); });
