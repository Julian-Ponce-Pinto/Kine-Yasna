// Servidor de la app "Ejercicio Terapéutico y Kinesioterapia".
// Guarda usuarios, historial y pautas en PostgreSQL (variable DATABASE_URL).
// Sin DATABASE_URL usa un archivo local data.json (solo para pruebas en tu computador).
//
// Roles:
//  - Usuario: entra solo con su nombre. Ve las pautas y SOLO su propio historial.
//  - Administradora: entra con la clave ADMIN_PASSWORD. Ve el avance de todos,
//    edita/oculta/elimina usuarios y agrega o quita pautas.
const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const COLS = ["patients", "log", "programs", "progex"];
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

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
    async list(col) { return (await pool.query("SELECT data FROM docs WHERE col=$1", [col])).rows.map((r) => r.data); },
    async logsOf(uid) { return (await pool.query("SELECT data FROM docs WHERE col='log' AND data->>'uid'=$1", [uid])).rows.map((r) => r.data); },
    async get(col, id) { const r = await pool.query("SELECT data FROM docs WHERE col=$1 AND id=$2", [col, id]); return r.rows[0] ? r.rows[0].data : null; },
    async put(col, id, data) {
      await pool.query(
        `INSERT INTO docs(col,id,data) VALUES($1,$2,$3)
         ON CONFLICT(col,id) DO UPDATE SET data=EXCLUDED.data, updated_at=now()`,
        [col, id, data]
      );
    },
    async del(col, id) { await pool.query("DELETE FROM docs WHERE col=$1 AND id=$2", [col, id]); },
    async delLogsOf(uid) { await pool.query("DELETE FROM docs WHERE col='log' AND data->>'uid'=$1", [uid]); },
    async putImg(id, mime, bytes) { await pool.query("INSERT INTO images(id,mime,bytes) VALUES($1,$2,$3)", [id, mime, bytes]); },
    async getImg(id) { const r = await pool.query("SELECT mime,bytes FROM images WHERE id=$1", [id]); return r.rows[0] || null; },
    async delImg(id) { await pool.query("DELETE FROM images WHERE id=$1", [id]); },
  };
} else {
  const file = path.join(__dirname, "data.json");
  const imgDir = path.join(__dirname, "data-images");
  let db = { docs: {} };
  const save = () => fs.writeFileSync(file, JSON.stringify(db));
  store = {
    kind: "archivo local (solo pruebas)",
    async init() {
      if (fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const c of COLS) db.docs[c] = db.docs[c] || {};
      fs.mkdirSync(imgDir, { recursive: true });
    },
    async list(col) { return Object.values(db.docs[col]); },
    async logsOf(uid) { return Object.values(db.docs.log).filter((l) => l.uid === uid); },
    async get(col, id) { return db.docs[col][id] || null; },
    async put(col, id, data) { db.docs[col][id] = data; save(); },
    async del(col, id) { delete db.docs[col][id]; save(); },
    async delLogsOf(uid) { for (const [k, l] of Object.entries(db.docs.log)) if (l.uid === uid) delete db.docs.log[k]; save(); },
    async putImg(id, mime, bytes) { fs.writeFileSync(path.join(imgDir, id), bytes); fs.writeFileSync(path.join(imgDir, id + ".type"), mime); },
    async getImg(id) {
      const f = path.join(imgDir, id);
      if (!fs.existsSync(f)) return null;
      return { mime: fs.readFileSync(f + ".type", "utf8"), bytes: fs.readFileSync(f) };
    },
    async delImg(id) { for (const f of [id, id + ".type"]) fs.rmSync(path.join(imgDir, f), { force: true }); },
  };
}
const all = async () => Object.fromEntries(await Promise.all(COLS.map(async (c) => [c, await store.list(c)])));

/* ---------- sesiones ---------- */
const sign = (s) => crypto.createHmac("sha256", SECRET).update(s).digest("base64url");
const mkToken = (r, u) => { const p = Buffer.from(JSON.stringify({ r, u: u || null, t: Date.now() })).toString("base64url"); return p + "." + sign(p); };
function readToken(req) {
  const m = (req.get("authorization") || "").match(/^Bearer ([\w-]+)\.([\w-]+)$/);
  if (!m) return null;
  const good = Buffer.from(sign(m[1])), got = Buffer.from(m[2]);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  try {
    const a = JSON.parse(Buffer.from(m[1], "base64url").toString());
    if (a.r === "admin" && Date.now() - a.t > 30 * 864e5) return null; // la sesión de administradora dura 30 días
    return a;
  } catch { return null; }
}
const need = (role) => (req, res, next) => {
  const a = readToken(req);
  if (!a) return res.status(401).json({ error: "Tu sesión terminó. Vuelve a entrar." });
  if (role === "admin" && a.r !== "admin") return res.status(403).json({ error: "Solo la administradora puede hacer esto." });
  req.auth = a; next();
};
const isAdmin = (req) => req.auth && req.auth.r === "admin";

/* ---------- API ---------- */
const okId = (s) => typeof s === "string" && /^[\w-]{1,80}$/.test(s);
const norm = (s) => String(s || "").trim().replace(/\s+/g, " ");
const key = (s) => norm(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch((e) => { console.error(e); res.status(500).json({ error: "Error del servidor" }); });
const json = express.json({ limit: "4mb" });
app.use("/api", (req, res, next) => { res.set("Cache-Control", "no-store"); next(); });

// Ingreso de usuario: solo con el nombre. Si no existe, se crea.
app.post("/api/login", json, wrap(async (req, res) => {
  const name = norm(req.body && req.body.name);
  if (name.length < 2 || name.length > 40) return res.status(400).json({ error: "Escribe tu nombre (entre 2 y 40 letras)." });
  const patients = await store.list("patients");
  let p = patients.find((x) => key(x.name) === key(name));
  if (!p) {
    p = { id: Date.now().toString(36) + crypto.randomBytes(4).toString("hex"), name, created: Date.now() };
    await store.put("patients", p.id, p);
  }
  res.json({ token: mkToken("user", p.id), patient: p });
}));

// Ingreso de administradora, con clave
const fails = new Map();
app.post("/api/admin/login", json, wrap(async (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: "Falta configurar la clave de administradora (ADMIN_PASSWORD) en Render." });
  const ip = req.ip || "x", f = fails.get(ip) || { n: 0, until: 0 };
  if (Date.now() < f.until) return res.status(429).json({ error: "Demasiados intentos. Espera un minuto e inténtalo otra vez." });
  const a = crypto.createHash("sha256").update(String((req.body && req.body.password) || "")).digest();
  const b = crypto.createHash("sha256").update(ADMIN_PASSWORD).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    f.n++; if (f.n >= 5) { f.until = Date.now() + 60000; f.n = 0; } fails.set(ip, f);
    return res.status(401).json({ error: "Clave incorrecta." });
  }
  fails.delete(ip);
  res.json({ token: mkToken("admin") });
}));

// Datos: la administradora recibe todo; cada usuario solo lo suyo
app.get("/api/data", need("user"), wrap(async (req, res) => {
  if (isAdmin(req)) return res.json(await all());
  const p = await store.get("patients", req.auth.u);
  if (!p) return res.status(401).json({ error: "Tu usuario ya no existe. Escribe tu nombre para entrar." });
  res.json({ patients: [p], log: await store.logsOf(p.id), programs: await store.list("programs"), progex: await store.list("progex") });
}));

app.put("/api/:col/:id", need("user"), json, wrap(async (req, res) => {
  const { col, id } = req.params;
  if (!COLS.includes(col) || !okId(id) || !req.body || typeof req.body !== "object" || Array.isArray(req.body)) return res.status(400).json({ error: "Datos no válidos" });
  if (!isAdmin(req)) {
    // un usuario solo puede registrar ejercicios a su nombre
    if (col !== "log" || req.body.uid !== req.auth.u) return res.status(403).json({ error: "No permitido" });
    const prev = await store.get("log", id);
    if (prev && prev.uid !== req.auth.u) return res.status(403).json({ error: "No permitido" });
  }
  await store.put(col, id, { ...req.body, id });
  res.json({ ok: true });
}));

app.delete("/api/:col/:id", need("admin"), wrap(async (req, res) => {
  const { col, id } = req.params;
  if (!COLS.includes(col) || !okId(id)) return res.status(400).json({ error: "Datos no válidos" });
  await store.del(col, id);
  if (col === "patients") await store.delLogsOf(id);
  res.json({ ok: true });
}));

app.post("/api/images", need("admin"), express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "10mb" }), wrap(async (req, res) => {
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

app.delete("/img/:id", need("admin"), wrap(async (req, res) => {
  if (!okId(req.params.id)) return res.sendStatus(400);
  await store.delImg(req.params.id);
  res.json({ ok: true });
}));

// Respaldo completo (solo administradora)
app.get("/api/export", need("admin"), wrap(async (req, res) => {
  const d = new Date();
  res.set("Content-Disposition", `attachment; filename="respaldo-ejercicios-${d.toISOString().slice(0, 10)}.json"`);
  res.json({ exportedAt: d.toISOString(), ...(await all()) });
}));

app.get("/healthz", (req, res) => res.send("ok"));
app.use(express.static(path.join(__dirname, "public"), { maxAge: 0 }));

store.init().then(() => {
  app.listen(PORT, () => console.log(`App lista en http://localhost:${PORT} · datos en ${store.kind}` + (ADMIN_PASSWORD ? "" : " · AVISO: falta ADMIN_PASSWORD")));
}).catch((e) => { console.error("No se pudo iniciar la base de datos:", e); process.exit(1); });
