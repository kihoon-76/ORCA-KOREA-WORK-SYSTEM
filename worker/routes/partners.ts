import { Hono } from "hono";
import type { Env, Variables } from "../types";
import { authMiddleware } from "../middleware";

// 거래처 마스터 — 공급사·수입대행(Buyer)·매수처·물류·관세사 등 회사 이름을 한 곳에서 통일 관리한다.
//  · name: 대표 이름 (수입/수출현황의 supplier·lc_bank·buyer 값과 같은 글자)
//  · aliases: 같은 회사를 부르는 다른 이름들 (쉼표 구분) — 합치기 할 때 자동으로 쌓인다
const app = new Hono<{ Bindings: Env; Variables: Variables }>();
app.use("*", authMiddleware);

const COLS = ["name", "type", "country", "aliases", "contact", "email", "phone", "note"];
export const PARTNER_TYPES = ["공급사", "수입대행(Buyer)", "매수처", "포워더·관세사", "기타"];

let ready = false;
async function ensure(db: D1Database) {
  if (ready) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS partners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE, type TEXT, country TEXT, aliases TEXT,
    contact TEXT, email TEXT, phone TEXT, note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT
  )`).run();
  ready = true;
}
function clean(body: any) {
  const out: Record<string, any> = {};
  for (const k of COLS) if (body[k] !== undefined) out[k] = typeof body[k] === "string" ? (body[k].trim() || null) : body[k];
  return out;
}

// 수입·수출현황에 쓰인 회사 이름별 사용 건수
async function usage(db: D1Database) {
  const rows = await db.prepare(`
    SELECT name, SUM(n) AS n FROM (
      SELECT TRIM(supplier) AS name, COUNT(*) AS n FROM imports WHERE TRIM(COALESCE(supplier,'')) <> '' GROUP BY TRIM(supplier)
      UNION ALL SELECT TRIM(lc_bank), COUNT(*) FROM imports WHERE TRIM(COALESCE(lc_bank,'')) <> '' GROUP BY TRIM(lc_bank)
      UNION ALL SELECT TRIM(buyer), COUNT(*) FROM exports WHERE TRIM(COALESCE(buyer,'')) <> '' GROUP BY TRIM(buyer)
      UNION ALL SELECT TRIM(lc_bank), COUNT(*) FROM exports WHERE TRIM(COALESCE(lc_bank,'')) <> '' GROUP BY TRIM(lc_bank)
    ) GROUP BY name`).all();
  const m: Record<string, number> = {};
  for (const r of (rows.results || []) as any[]) m[r.name] = Number(r.n);
  return m;
}

app.get("/", async (c) => {
  const db = c.env.DB;
  await ensure(db);
  const [list, used] = await Promise.all([db.prepare("SELECT * FROM partners ORDER BY type, name").all(), usage(db)]);
  const items = ((list.results || []) as any[]).map((p) => ({ ...p, used: used[p.name] || 0 }));
  // 거래 기록에는 있는데 거래처 목록에 없는 이름 (등록 필요)
  const known = new Set(items.map((p) => p.name));
  const unregistered = Object.entries(used).filter(([n]) => !known.has(n)).map(([name, n]) => ({ name, used: n }));
  return c.json({ items, unregistered, types: PARTNER_TYPES });
});

app.post("/", async (c) => {
  const db = c.env.DB;
  await ensure(db);
  const d = clean(await c.req.json().catch(() => ({})));
  if (!d.name) return c.json({ error: "회사 이름을 입력해 주세요" }, 400);
  const cols = Object.keys(d);
  try {
    const res = await db.prepare(`INSERT INTO partners (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).bind(...cols.map((k) => d[k])).run();
    return c.json({ ok: true, item: await db.prepare("SELECT * FROM partners WHERE id = ?").bind(res.meta.last_row_id).first() });
  } catch {
    return c.json({ error: "이미 같은 이름의 거래처가 있습니다" }, 400);
  }
});

// 이름을 바꾸면 수입·수출현황에 적힌 이름도 같이 바꾼다
app.put("/:id", async (c) => {
  const db = c.env.DB;
  await ensure(db);
  const id = c.req.param("id");
  const before = await db.prepare("SELECT * FROM partners WHERE id = ?").bind(id).first<any>();
  if (!before) return c.json({ error: "없음" }, 404);
  const d = clean(await c.req.json().catch(() => ({})));
  const cols = Object.keys(d);
  const stmts: D1PreparedStatement[] = [];
  if (cols.length) stmts.push(db.prepare(`UPDATE partners SET ${cols.map((k) => `${k} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ?`).bind(...cols.map((k) => d[k]), id));
  if (d.name && d.name !== before.name) stmts.push(...renameStmts(db, before.name, d.name));
  try { await db.batch(stmts); } catch { return c.json({ error: "이미 같은 이름의 거래처가 있습니다" }, 400); }
  return c.json({ ok: true, item: await db.prepare("SELECT * FROM partners WHERE id = ?").bind(id).first() });
});

function renameStmts(db: D1Database, from: string, to: string) {
  return [
    db.prepare("UPDATE imports SET supplier = ? WHERE TRIM(supplier) = ?").bind(to, from),
    db.prepare("UPDATE imports SET lc_bank = ? WHERE TRIM(lc_bank) = ?").bind(to, from),
    db.prepare("UPDATE exports SET buyer = ? WHERE TRIM(buyer) = ?").bind(to, from),
    db.prepare("UPDATE exports SET lc_bank = ? WHERE TRIM(lc_bank) = ?").bind(to, from),
  ];
}

// 같은 회사 합치기: from 이름으로 적힌 거래를 전부 to 이름으로 바꾸고, from은 to의 별칭으로 남긴다
app.post("/merge", async (c) => {
  const db = c.env.DB;
  await ensure(db);
  const { from, to } = await c.req.json().catch(() => ({} as any));
  if (!from || !to || from === to) return c.json({ error: "합칠 두 이름을 골라 주세요" }, 400);
  const target = await db.prepare("SELECT * FROM partners WHERE name = ?").bind(to).first<any>();
  if (!target) return c.json({ error: "합칠 대상 거래처가 목록에 없습니다" }, 400);
  const aliases = Array.from(new Set([...(target.aliases || "").split(",").map((s: string) => s.trim()).filter(Boolean), from])).join(", ");
  await db.batch([
    ...renameStmts(db, from, to),
    db.prepare("UPDATE partners SET aliases = ?, updated_at = datetime('now') WHERE id = ?").bind(aliases, target.id),
    db.prepare("DELETE FROM partners WHERE name = ?").bind(from),
  ]);
  return c.json({ ok: true });
});

app.delete("/:id", async (c) => {
  const db = c.env.DB;
  await ensure(db);
  await db.prepare("DELETE FROM partners WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

export default app;
