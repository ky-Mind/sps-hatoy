// SPS Hatoy: server data sekolah.
// Satu sekolah punya banyak anggota (admin / guru). Semua anggota membaca dan menulis dokumen yang sama.
// Setiap perubahan dicatat di tabel log (siapa, kapan, dokumen apa) supaya transparan.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS schools (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS members (school_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, name TEXT, added_by TEXT, added_at INTEGER NOT NULL, PRIMARY KEY (school_id, email))`,
  `CREATE INDEX IF NOT EXISTS members_email ON members(email)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS log (seq INTEGER PRIMARY KEY AUTOINCREMENT, school_id TEXT NOT NULL, k TEXT NOT NULL, action TEXT NOT NULL, by_email TEXT NOT NULL, by_name TEXT, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS log_school ON log(school_id, seq)`,
  `CREATE TABLE IF NOT EXISTS docs (school_id TEXT NOT NULL, k TEXT NOT NULL, v TEXT, seq INTEGER NOT NULL, PRIMARY KEY (school_id, k))`,
  `CREATE INDEX IF NOT EXISTS docs_seq ON docs(school_id, seq)`,
];
let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((q) => db.prepare(q)));
  schemaReady = true;
}

const SESSION_DAYS = 60;
const MAX_DOC = 1_800_000; // batas ukuran satu dokumen (D1: 2 MB per baris)
const ROLES = new Set(["admin", "guru"]);

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS },
  });
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
};
const fail = (status, pesan) => json({ error: pesan }, status);

async function sha256(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const randomToken = () => {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
};
const normEmail = (e) => String(e || "").trim().toLowerCase();
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;

// Cek token akses Google: harus milik project Google Cloud kita dan emailnya terverifikasi.
async function verifyGoogle(token, env) {
  if (env.DEV_LOGIN === "1" && token.startsWith("dev:")) {
    const email = normEmail(token.slice(4));
    return { email, name: email.split("@")[0] };
  }
  const info = await fetch("https://oauth2.googleapis.com/tokeninfo?access_token=" + encodeURIComponent(token));
  if (!info.ok) return null;
  const t = await info.json();
  const client = String(t.azp || t.aud || "");
  if (!client.startsWith(env.GOOGLE_PROJECT + "-")) return null;
  if (!t.email || String(t.email_verified) !== "true") return null;
  let name = "";
  try {
    const u = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: "Bearer " + token } });
    if (u.ok) {
      const j = await u.json();
      name = j.given_name || j.name || "";
    }
  } catch (e) {}
  return { email: normEmail(t.email), name };
}

async function currentUser(req, env) {
  const h = req.headers.get("authorization") || "";
  if (!h.startsWith("Bearer ")) return null;
  const hash = await sha256(h.slice(7));
  const s = await env.DB.prepare("SELECT email, name, expires_at FROM sessions WHERE token_hash = ?").bind(hash).first();
  if (!s || s.expires_at < Date.now()) return null;
  return { email: s.email, name: s.name, hash };
}
const membership = (env, email) =>
  env.DB.prepare(
    "SELECT m.school_id AS id, m.role, s.name FROM members m JOIN schools s ON s.id = m.school_id WHERE m.email = ? ORDER BY m.added_at LIMIT 1"
  )
    .bind(email)
    .first();

async function logAction(env, school, k, action, user) {
  const r = await env.DB.prepare("INSERT INTO log (school_id, k, action, by_email, by_name, at) VALUES (?, ?, ?, ?, ?, ?) RETURNING seq")
    .bind(school, k, action, user.email, user.name || null, Date.now())
    .first();
  return r.seq;
}

async function handle(req, env) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const M = req.method;
  if (M === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (path === "" || path === "/") return json({ ok: true, app: "SPS Hatoy" });
  await ensureSchema(env.DB);

  // ---- masuk: tukar token Google dengan sesi server
  if (path === "/api/login" && M === "POST") {
    const body = await req.json().catch(() => ({}));
    const g = body.google_token ? await verifyGoogle(String(body.google_token), env) : null;
    if (!g) return fail(401, "Login Google tidak valid");
    const token = randomToken();
    await env.DB.prepare("INSERT INTO sessions (token_hash, email, name, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await sha256(token), g.email, g.name || null, Date.now() + SESSION_DAYS * 864e5)
      .run();
    await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(Date.now()).run();
    if (g.name) await env.DB.prepare("UPDATE members SET name = ? WHERE email = ?").bind(g.name, g.email).run();
    return json({ session: token, email: g.email, name: g.name, school: await membership(env, g.email) });
  }

  const user = await currentUser(req, env);
  if (!user) return fail(401, "Sesi habis, silakan masuk lagi");

  if (path === "/api/logout" && M === "POST") {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(user.hash).run();
    return json({ ok: true });
  }
  if (path === "/api/me" && M === "GET") return json({ email: user.email, name: user.name, school: await membership(env, user.email) });

  // ---- buat sekolah baru (pembuatnya jadi admin)
  if (path === "/api/school" && M === "POST") {
    if (await membership(env, user.email)) return fail(409, "Akun ini sudah tergabung di sekolah");
    const body = await req.json().catch(() => ({}));
    const name = String(body.name || "").trim().slice(0, 120);
    if (!name) return fail(400, "Nama sekolah wajib diisi");
    const id = "sch_" + randomToken().slice(0, 20);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO schools (id, name, created_by, created_at) VALUES (?, ?, ?, ?)").bind(id, name, user.email, now),
      env.DB.prepare("INSERT INTO members (school_id, email, role, name, added_by, added_at) VALUES (?, ?, 'admin', ?, ?, ?)").bind(id, user.email, user.name || null, user.email, now),
    ]);
    await logAction(env, id, "_sekolah", "buat", user);
    return json({ school: { id, name, role: "admin" } });
  }

  const me = await membership(env, user.email);
  if (!me) return fail(403, "Akun ini belum tergabung di sekolah mana pun");
  const isAdmin = me.role === "admin";
  const sid = me.id;

  // ---- dokumen bersama
  if (path === "/api/docs" && M === "GET") {
    const since = Math.max(0, parseInt(url.searchParams.get("since") || "0", 10) || 0);
    const rows = await env.DB.prepare("SELECT k, v, seq FROM docs WHERE school_id = ? AND seq > ? ORDER BY seq").bind(sid, since).all();
    const docs = rows.results.map((r) => ({ k: r.k, v: r.v === null ? null : JSON.parse(r.v), seq: r.seq }));
    const top = await env.DB.prepare("SELECT COALESCE(MAX(seq), 0) AS s FROM docs WHERE school_id = ?").bind(sid).first();
    return json({ docs, seq: top.s, school: me });
  }
  if (path === "/api/docs" && M === "PUT") {
    const body = await req.json().catch(() => null);
    const list = Array.isArray(body?.docs) ? body.docs : null;
    if (!list || list.length > 200) return fail(400, "Format data salah");
    let last = 0;
    for (const d of list) {
      const k = String(d.k || "");
      if (!k || k.length > 200) return fail(400, "Kunci dokumen salah");
      const v = d.v === null || d.v === undefined ? null : JSON.stringify(d.v);
      if (v && v.length > MAX_DOC) return fail(413, "Dokumen terlalu besar: " + k);
      const seq = await logAction(env, sid, k, v === null ? "hapus" : "ubah", user);
      await env.DB.prepare("INSERT INTO docs (school_id, k, v, seq) VALUES (?, ?, ?, ?) ON CONFLICT(school_id, k) DO UPDATE SET v = excluded.v, seq = excluded.seq")
        .bind(sid, k, v, seq)
        .run();
      last = seq;
    }
    return json({ ok: true, seq: last });
  }

  // ---- riwayat perubahan
  if (path === "/api/log" && M === "GET") {
    const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get("limit") || "60", 10) || 60));
    const rows = await env.DB.prepare(
      "SELECT k, action, by_email AS email, by_name AS name, at FROM log WHERE school_id = ? ORDER BY seq DESC LIMIT ?"
    )
      .bind(sid, limit)
      .all();
    return json({ log: rows.results });
  }

  // ---- anggota sekolah
  if (path === "/api/members" && M === "GET") {
    const rows = await env.DB.prepare("SELECT email, role, name, added_by, added_at FROM members WHERE school_id = ? ORDER BY added_at").bind(sid).all();
    return json({ members: rows.results, me: { email: user.email, role: me.role }, school: me });
  }
  if (path === "/api/members" && M === "POST") {
    if (!isAdmin) return fail(403, "Hanya admin yang bisa menambah anggota");
    const body = await req.json().catch(() => ({}));
    const email = normEmail(body.email);
    const role = String(body.role || "guru");
    if (!validEmail(email)) return fail(400, "Alamat email tidak valid");
    if (!ROLES.has(role)) return fail(400, "Peran tidak valid");
    const other = await membership(env, email);
    if (other && other.id !== sid) return fail(409, "Email ini sudah tergabung di sekolah lain");
    if (other && other.role === "admin" && role !== "admin") {
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM members WHERE school_id = ? AND role = 'admin'").bind(sid).first();
      if (n.n <= 1) return fail(409, "Sekolah harus punya minimal satu admin");
    }
    await env.DB.prepare(
      "INSERT INTO members (school_id, email, role, added_by, added_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(school_id, email) DO UPDATE SET role = excluded.role"
    )
      .bind(sid, email, role, user.email, Date.now())
      .run();
    await logAction(env, sid, "_anggota:" + email, other ? "peran:" + role : "tambah:" + role, user);
    return json({ ok: true });
  }
  if (path.startsWith("/api/members/") && M === "DELETE") {
    const email = normEmail(decodeURIComponent(path.slice("/api/members/".length)));
    if (!isAdmin && email !== user.email) return fail(403, "Hanya admin yang bisa menghapus anggota");
    const target = await env.DB.prepare("SELECT role FROM members WHERE school_id = ? AND email = ?").bind(sid, email).first();
    if (!target) return fail(404, "Anggota tidak ditemukan");
    if (target.role === "admin") {
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM members WHERE school_id = ? AND role = 'admin'").bind(sid).first();
      if (n.n <= 1) return fail(409, "Sekolah harus punya minimal satu admin");
    }
    await env.DB.prepare("DELETE FROM members WHERE school_id = ? AND email = ?").bind(sid, email).run();
    await logAction(env, sid, "_anggota:" + email, "keluar", user);
    return json({ ok: true });
  }

  // ---- hapus sekolah beserta semua datanya (hanya admin)
  if (path === "/api/school" && M === "DELETE") {
    if (!isAdmin) return fail(403, "Hanya admin yang bisa menghapus sekolah");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM docs WHERE school_id = ?").bind(sid),
      env.DB.prepare("DELETE FROM log WHERE school_id = ?").bind(sid),
      env.DB.prepare("DELETE FROM members WHERE school_id = ?").bind(sid),
      env.DB.prepare("DELETE FROM schools WHERE id = ?").bind(sid),
    ]);
    return json({ ok: true });
  }
  return fail(404, "Tidak ditemukan");
}

export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch (e) {
      console.error(e);
      return fail(500, "Terjadi kesalahan di server");
    }
  },
};
