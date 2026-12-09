import { Hono } from "hono";
import type { Env, Variables } from "../types";
import { authMiddleware } from "../middleware";

// 자금 일정 캘린더
//  · 오르카가 대행사(HFS·KP한석·다산바이오 등)나 업체에 입금할 돈(flow=orca)과
//    대행사가 공급사에 송금·LC 개설/결제하는 일정(flow=agent, 참고용)을 날짜별로 관리한다.
//  · status: planned(예정) / done(완료)
const app = new Hono<{ Bindings: Env; Variables: Variables }>();
app.use("*", authMiddleware);

const COLS = ["payer", "payee", "partner", "item", "kind", "flow", "amount", "currency", "start_date", "end_date", "confidence", "status", "note", "import_id"];

let ready = false;
async function ensureTables(db: D1Database) {
  if (ready) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS fund_schedule (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      partner TEXT, item TEXT NOT NULL, kind TEXT, flow TEXT NOT NULL DEFAULT 'orca',
      amount REAL, currency TEXT DEFAULT 'KRW',
      start_date TEXT, end_date TEXT, confidence TEXT DEFAULT '예정', status TEXT NOT NULL DEFAULT 'planned',
      note TEXT, import_id INTEGER,
      created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_fund_schedule_date ON fund_schedule(start_date)"),
  ]);
  // 보내는 곳 → 받는 곳 (예: 오르카 → KP한석, KP한석 → Pawanputra)
  for (const col of ["payer", "payee"]) {
    try { await db.prepare(`ALTER TABLE fund_schedule ADD COLUMN ${col} TEXT`).run(); } catch { /* 이미 있음 */ }
  }
  ready = true;
}
function clean(body: any) {
  const out: Record<string, any> = {};
  for (const k of COLS) if (body[k] !== undefined) out[k] = body[k] === "" ? null : body[k];
  return out;
}

app.get("/", async (c) => {
  const db = c.env.DB;
  await ensureTables(db);
  const r = await db.prepare("SELECT * FROM fund_schedule ORDER BY start_date IS NULL, start_date, id").all();
  return c.json({ items: r.results || [] });
});

app.post("/", async (c) => {
  const db = c.env.DB;
  await ensureTables(db);
  const d = clean(await c.req.json().catch(() => ({})));
  if (!d.item) return c.json({ error: "내용을 입력해 주세요" }, 400);
  d.created_by = c.get("user").uid;
  const cols = Object.keys(d);
  const res = await db.prepare(`INSERT INTO fund_schedule (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).bind(...cols.map((k) => d[k])).run();
  return c.json({ ok: true, item: await db.prepare("SELECT * FROM fund_schedule WHERE id = ?").bind(res.meta.last_row_id).first() });
});

app.put("/:id", async (c) => {
  const db = c.env.DB;
  await ensureTables(db);
  const d = clean(await c.req.json().catch(() => ({})));
  const cols = Object.keys(d);
  if (cols.length) await db.prepare(`UPDATE fund_schedule SET ${cols.map((k) => `${k} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ?`).bind(...cols.map((k) => d[k]), c.req.param("id")).run();
  return c.json({ ok: true, item: await db.prepare("SELECT * FROM fund_schedule WHERE id = ?").bind(c.req.param("id")).first() });
});

app.delete("/:id", async (c) => {
  const db = c.env.DB;
  await ensureTables(db);
  await db.prepare("DELETE FROM fund_schedule WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

export default app;
