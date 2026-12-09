import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { PageHeader, Spinner, Modal, Field, Icon, useList } from "../components/ui";

// 자금 일정 캘린더 — 오르카 입금(진한 초록) · 대행사 송금/LC(참고, 연한 파랑) · 점선 = 예상/미정
type Row = {
  id: number; payer?: string; payee?: string; partner?: string; item: string; kind?: string; flow: "orca" | "agent";
  amount?: number | null; currency?: string; start_date?: string | null; end_date?: string | null;
  confidence?: string; status: "planned" | "done"; note?: string;
};

const PARTNERS = ["HFS", "KP한석", "다산바이오", "KSL", "블루오션", "오르카 직접"];
const KINDS = ["오르카→HFS 입금", "오르카→한석 입금", "오르카→다산 입금", "오르카 송금", "HFS→공급사 송금", "LC 개설", "LC 결제", "TT 송금"];
const CONF = ["확정", "예정", "예상", "미정", "확인 필요"];
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const md = (s?: string | null) => (s ? `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : "");
// 자금 흐름: 보내는 곳 → 받는 곳 (비어 있으면 구분·대행사로 추정)
export function payer(r: Partial<Row>) { return (r.payer || "").trim() || (r.flow === "orca" ? "오르카" : (r.partner || "대행사")); }
export function payee(r: Partial<Row>) { return (r.payee || "").trim() || (r.flow === "orca" ? (r.partner && r.partner !== "오르카 직접" ? r.partner : "?") : "공급사"); }
const route = (r: Partial<Row>) => `${payer(r)} → ${payee(r)}`;
const pkey = (r: Row) => (r.partner || "").trim() || "(미지정)";
const soft = (r: Row) => ["예상", "미정", "확인 필요"].includes(r.confidence || "");

export function money(v?: number | null, cur?: string, compact = false) {
  if (v == null || isNaN(Number(v))) return "금액 미정";
  const n = Number(v);
  if (cur === "USD") return compact && n >= 10000 ? `$${(n / 1000).toFixed(0)}k` : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (compact) {
    if (n >= 1e8) return `${(n / 1e8).toFixed(2).replace(/\.?0+$/, "")}억`;
    if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString()}만`;
  }
  return `${n.toLocaleString()}원`;
}

function chipClass(r: Row) {
  const base = r.flow === "orca" ? "bg-green-700 text-white border-green-700" : "bg-sky-50 text-sky-900 border-sky-300";
  return `${base} ${soft(r) ? "border-dashed border-2" : "border"} ${r.status === "done" ? "opacity-45 line-through" : ""}`;
}

export default function Funds({ embedded = false }: { embedded?: boolean }) {
  const { items, loading, reload } = useList<Row>("/funds");
  const today = ymd(new Date());
  const [month, setMonth] = useState(today.slice(0, 7));
  const [showAgent, setShowAgent] = useState(true); // 달력: 대행사 송금·LC도 기본 표시
  const [listAgent, setListAgent] = useState(false); // 목록: 처음엔 오르카가 입금할 돈만
  const [pSel, setPSel] = useState<string[] | null>(null); // 달력 대행사 필터 (null = 전체)
  const [lSel, setLSel] = useState<string[] | null>(null); // 목록 대행사 필터
  const [showDone, setShowDone] = useState(true);
  const [ev, setEv] = useState<Partial<Row> | null>(null);

  const base = items.filter((r) => showDone || r.status !== "done");
  const uniq = (rows: Row[]) => Array.from(new Set(rows.map(pkey))).sort((a, b) => a.localeCompare(b, "ko"));
  // 달력
  const calBase = base.filter((r) => showAgent || r.flow === "orca");
  const visible = calBase.filter((r) => !pSel || pSel.includes(pkey(r)));
  const pf = <PartnerFilter all={uniq(calBase)} sel={pSel} onChange={setPSel} />;
  // 목록 (달력과 별도 필터)
  const listBase = base.filter((r) => listAgent || r.flow === "orca");
  const listRows = listBase.filter((r) => !lSel || lSel.includes(pkey(r)));
  const lf = <PartnerFilter all={uniq(listBase)} sel={lSel} onChange={setLSel} />;
  const inMonth = listRows.filter((r) => r.start_date && r.start_date.slice(0, 7) === month);
  const undated = listRows.filter((r) => !r.start_date);

  const kpi = useMemo(() => {
    const mine = items.filter((r) => r.flow === "orca" && r.status !== "done" && r.start_date?.slice(0, 7) === month);
    const sum = (cur: string) => mine.filter((r) => (r.currency || "KRW") === cur).reduce((a, r) => a + (Number(r.amount) || 0), 0);
    const in7 = ymd(new Date(Date.now() + 7 * 864e5));
    return {
      krw: sum("KRW"), usd: sum("USD"), cnt: mine.length,
      soon: items.filter((r) => r.status !== "done" && r.start_date && r.start_date >= today && r.start_date <= in7).length,
      overdue: items.filter((r) => r.status !== "done" && (r.end_date || r.start_date) && (r.end_date || r.start_date)! < today).length,
      undated: items.filter((r) => !r.start_date && r.status !== "done").length,
    };
  }, [items, month, today]);

  // 달력 칸 (일요일 시작)
  const cells = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const first = new Date(y, m - 1, 1);
    const start = new Date(first); start.setDate(1 - first.getDay());
    const last = new Date(y, m, 0);
    const n = Math.ceil((first.getDay() + last.getDate()) / 7) * 7;
    return Array.from({ length: n }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return ymd(d); });
  }, [month]);
  const byDay = useMemo(() => {
    const m: Record<string, Row[]> = {};
    for (const r of visible) if (r.start_date) (m[r.start_date] ||= []).push(r);
    return m;
  }, [visible]);

  function shift(k: number) {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + k, 1);
    setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
  }
  async function save() {
    if (!ev?.item) return alert("내용을 입력해 주세요");
    const body = { ...ev, amount: ev.amount === ("" as any) || ev.amount == null ? null : Number(ev.amount) };
    if (ev.id) await api.put(`/funds/${ev.id}`, body); else await api.post("/funds", body);
    setEv(null); reload();
  }
  async function toggleDone(r: Row) {
    await api.put(`/funds/${r.id}`, { status: r.status === "done" ? "planned" : "done" });
    reload();
  }
  async function remove(id: number) {
    if (!confirm("이 일정을 삭제할까요?")) return;
    await api.del(`/funds/${id}`); setEv(null); reload();
  }

  const [y, m] = month.split("-").map(Number);
  return (
    <div className="space-y-5">
      {(() => {
        const add = <button className="btn-primary" onClick={() => setEv({ flow: "orca", currency: "KRW", confidence: "예정", status: "planned", start_date: today })}>+ 자금 일정 추가</button>;
        const sub = "오르카가 대행사·업체에 입금할 돈과, 대행사의 공급사 송금·LC 일정을 달력으로 봅니다";
        return embedded
          ? <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-on-surface-variant">{sub}</p>{add}</div>
          : <PageHeader title="자금 일정" subtitle={sub} action={add} />;
      })()}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label={`${m}월 오르카 입금 예정`} value={kpi.krw ? money(kpi.krw, "KRW", true) : "-"} sub={`${kpi.cnt}건${kpi.usd ? ` · USD ${money(kpi.usd, "USD")}` : ""} (완료 제외)`} />
        <Kpi label="7일 이내 일정" value={`${kpi.soon}건`} tone={kpi.soon ? "amber" : undefined} />
        <Kpi label="기한 지났는데 미완료" value={`${kpi.overdue}건`} sub="완료 처리했는지 확인" tone={kpi.overdue ? "red" : undefined} />
        <Kpi label="날짜 미정" value={`${kpi.undated}건`} sub="결제일 확인 필요" />
      </div>

      <div className="card p-4">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <button className="btn-secondary px-2" onClick={() => shift(-1)}><Icon name="chevron_left" /></button>
          <h2 className="headline text-xl font-bold text-primary">{y}년 {m}월</h2>
          <button className="btn-secondary px-2" onClick={() => shift(1)}><Icon name="chevron_right" /></button>
          <button className="text-xs text-secondary hover:underline" onClick={() => setMonth(today.slice(0, 7))}>오늘</button>
          <div className="flex-1" />
          {pf}
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={showAgent} onChange={(e) => setShowAgent(e.target.checked)} />달력에 대행사 송금·LC(참고) 표시</label>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />완료 건 보기</label>
        </div>
        <div className="mb-3 flex flex-wrap gap-3 text-[11px] text-on-surface-variant">
          <span className="flex items-center gap-1"><i className="inline-block h-3 w-4 rounded bg-green-700" />오르카가 입금할 돈</span>
          <span className="flex items-center gap-1"><i className="inline-block h-3 w-4 rounded border border-sky-300 bg-sky-50" />대행사 송금·LC (참고)</span>
          <span className="flex items-center gap-1"><i className="inline-block h-3 w-4 rounded border-2 border-dashed border-slate-400" />예상·미정 (확정 아님)</span>
          <span className="flex items-center gap-1"><span className="line-through opacity-50">완료</span></span>
        </div>

        <div className="overflow-x-auto">
          <div className="grid min-w-[760px] grid-cols-7 border-l border-t border-outline-variant text-xs">
            {WEEK.map((w, i) => <div key={w} className={`border-b border-r border-outline-variant bg-surface-container-low px-2 py-1 text-center font-semibold ${i === 0 ? "text-red-600" : i === 6 ? "text-blue-600" : ""}`}>{w}</div>)}
            {cells.map((d, i) => {
              const out = d.slice(0, 7) !== month;
              const list = byDay[d] || [];
              return (
                <div key={d} className={`min-h-[96px] border-b border-r border-outline-variant p-1 ${out ? "bg-surface-container-low/60 text-slate-400" : ""} ${d === today ? "bg-amber-50" : ""}`}>
                  <div className={`mb-1 flex items-center justify-between text-[11px] font-semibold ${i % 7 === 0 ? "text-red-600" : i % 7 === 6 ? "text-blue-600" : ""}`}>
                    <span>{Number(d.slice(8))}</span>{d === today && <span className="rounded bg-amber-500 px-1 text-[10px] text-white">오늘</span>}
                  </div>
                  <div className="space-y-1">
                    {list.map((r) => (
                      <button key={r.id} onClick={() => setEv({ ...r })} title={`${route(r)}\n${r.item}\n${r.kind || ""} · ${money(r.amount, r.currency)}\n${r.note || ""}`}
                        className={`block w-full rounded px-1.5 py-0.5 text-left leading-tight ${chipClass(r)}`}>
                        <div className="truncate text-[10px] font-bold opacity-95">{r.status === "done" ? "✔ " : ""}{route(r)}</div>
                        <div className="truncate font-semibold">{r.item}</div>
                        <div className="truncate text-[10px] opacity-90">{money(r.amount, r.currency, true)}{r.end_date && r.end_date !== r.start_date ? ` · ~${md(r.end_date)}` : ""}</div>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="card p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-primary">{m}월 목록 <span className="text-xs font-normal text-on-surface-variant">{listAgent ? "(오르카 입금 + 대행사 송금·LC)" : "(오르카가 입금할 돈)"}</span></h3>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={listAgent} onChange={(e) => setListAgent(e.target.checked)} />목록에 대행사 송금·LC도 보기</label>
        </div>
        <ListTable rows={inMonth} onOpen={(r) => setEv({ ...r })} onToggle={toggleDone} filter={lf} />
        <h3 className="mb-2 mt-5 font-bold text-primary">날짜 미정</h3>
        <ListTable rows={undated} onOpen={(r) => setEv({ ...r })} onToggle={toggleDone} filter={lf} />
      </div>

      <Modal open={!!ev} onClose={() => setEv(null)} title={ev?.id ? "자금 일정 수정" : "자금 일정 추가"}>
        {ev && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="구분">
                <select className="input" value={ev.flow} onChange={(e) => setEv({ ...ev, flow: e.target.value as any })}>
                  <option value="orca">오르카가 입금할 돈</option>
                  <option value="agent">대행사 송금·LC (참고)</option>
                </select>
              </Field>
              <Field label="대행사 / 상대">
                <input className="input" list="fund-partners" value={ev.partner || ""} onChange={(e) => setEv({ ...ev, partner: e.target.value })} />
                <datalist id="fund-partners">{PARTNERS.map((p) => <option key={p} value={p} />)}</datalist>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="보내는 곳"><input className="input" list="fund-parties" value={ev.payer ?? ""} placeholder={payer({ ...ev, payer: "" })} onChange={(e) => setEv({ ...ev, payer: e.target.value })} /></Field>
              <Field label="받는 곳"><input className="input" list="fund-parties" value={ev.payee ?? ""} placeholder={payee({ ...ev, payee: "" })} onChange={(e) => setEv({ ...ev, payee: e.target.value })} /></Field>
              <datalist id="fund-parties">{["오르카", ...PARTNERS.filter((p) => p !== "오르카 직접"), "Pawanputra", "Idhan", "Excellence", "PT.NMS", "Solana", "Mewah"].map((p) => <option key={p} value={p} />)}</datalist>
            </div>
            <Field label="내용 (거래·품목)"><input className="input" value={ev.item || ""} onChange={(e) => setEv({ ...ev, item: e.target.value })} placeholder="예: Pawanputra ES2826 잔금" /></Field>
            <Field label="종류">
              <input className="input" list="fund-kinds" value={ev.kind || ""} onChange={(e) => setEv({ ...ev, kind: e.target.value })} />
              <datalist id="fund-kinds">{KINDS.map((p) => <option key={p} value={p} />)}</datalist>
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2"><Field label="금액"><input className="input" type="number" value={ev.amount ?? ""} onChange={(e) => setEv({ ...ev, amount: e.target.value as any })} /></Field></div>
              <Field label="통화">
                <select className="input" value={ev.currency || "KRW"} onChange={(e) => setEv({ ...ev, currency: e.target.value })}><option>KRW</option><option>USD</option></select>
              </Field>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Field label="날짜"><input className="input" type="date" value={ev.start_date || ""} onChange={(e) => setEv({ ...ev, start_date: e.target.value })} /></Field>
              <Field label="~까지 (기한)"><input className="input" type="date" value={ev.end_date || ""} onChange={(e) => setEv({ ...ev, end_date: e.target.value })} /></Field>
              <Field label="확정 여부">
                <select className="input" value={ev.confidence || "예정"} onChange={(e) => setEv({ ...ev, confidence: e.target.value })}>{CONF.map((c) => <option key={c}>{c}</option>)}</select>
              </Field>
            </div>
            <Field label="메모"><textarea className="input" rows={3} value={ev.note || ""} onChange={(e) => setEv({ ...ev, note: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ev.status === "done"} onChange={(e) => setEv({ ...ev, status: e.target.checked ? "done" : "planned" })} />입금·송금 완료</label>
            <div className="flex justify-between pt-2">
              {ev.id ? <button className="btn-danger" onClick={() => remove(ev.id!)}>삭제</button> : <span />}
              <div className="flex gap-2"><button className="btn-secondary" onClick={() => setEv(null)}>취소</button><button className="btn-primary" onClick={save}>저장</button></div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function ListTable({ rows, onOpen, onToggle, filter }: { rows: Row[]; onOpen: (r: Row) => void; onToggle: (r: Row) => void; filter: ReactNode }) {
  if (!rows.length) return <p className="py-3 text-sm text-on-surface-variant">없음</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead><tr className="border-b border-outline-variant text-left text-xs text-on-surface-variant">
          <th className="py-2">날짜</th><th>{filter}</th><th>자금 흐름</th><th>내용</th><th>종류</th><th className="text-right">금액</th><th>확정</th><th>메모</th><th className="text-center">완료</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={`cursor-pointer border-b border-outline-variant/60 hover:bg-surface-container-low ${r.status === "done" ? "text-slate-400 line-through" : ""}`} onClick={() => onOpen(r)}>
              <td className="whitespace-nowrap py-2">{r.start_date ? md(r.start_date) : "-"}{r.end_date && r.end_date !== r.start_date ? `~${md(r.end_date)}` : ""}</td>
              <td className="whitespace-nowrap"><span className={`mr-1 inline-block h-2 w-2 rounded-full ${r.flow === "orca" ? "bg-green-700" : "bg-sky-300"}`} />{r.partner}</td>
              <td className="whitespace-nowrap text-xs font-semibold">{payer(r)} <span className="text-on-surface-variant">→</span> {payee(r)}</td>
              <td className="font-medium">{r.item}</td>
              <td className="whitespace-nowrap text-xs">{r.kind}</td>
              <td className="whitespace-nowrap text-right">{money(r.amount, r.currency)}</td>
              <td className="whitespace-nowrap text-xs">{r.confidence}</td>
              <td className="max-w-[260px] truncate text-xs text-on-surface-variant" title={r.note}>{r.note}</td>
              <td className="text-center" onClick={(e) => { e.stopPropagation(); onToggle(r); }}>
                <input type="checkbox" readOnly checked={r.status === "done"} className="cursor-pointer" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "red" | "amber" }) {
  return (
    <div className="card p-3">
      <div className="text-xs text-on-surface-variant">{label}</div>
      <div className={`mt-0.5 text-xl font-bold ${tone === "red" ? "text-error" : tone === "amber" ? "text-amber-700" : "text-primary"}`}>{value}</div>
      {sub && <div className="text-[11px] text-on-surface-variant">{sub}</div>}
    </div>
  );
}

// 엑셀 필터처럼: 대행사 목록 체크박스 (전체 선택/해제)
function PartnerFilter({ all, sel, onChange }: { all: string[]; sel: string[] | null; onChange: (v: string[] | null) => void }) {
  const [pos, setPos] = useState<{ x: number; y?: number; up?: number } | null>(null);
  const open = pos != null;
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setPos(null); };
    const close = () => setPos(null);
    document.addEventListener("mousedown", h);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => { document.removeEventListener("mousedown", h); window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [open]);
  function toggleOpen() {
    if (open) return setPos(null);
    const r = btn.current!.getBoundingClientRect();
    const x = Math.min(r.left, window.innerWidth - 210);
    // 화면 아래쪽이면 위로 펼친다
    setPos(window.innerHeight - r.bottom < 260 ? { x, up: window.innerHeight - r.top + 4 } : { x, y: r.bottom + 4 });
  }
  const cur = sel ?? all;
  const active = sel != null;
  function toggle(p: string) {
    const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p];
    onChange(next.length === all.length && all.every((a) => next.includes(a)) ? null : next);
  }
  const label = !active ? "대행사: 전체" : cur.length === 0 ? "대행사: 없음" : cur.length === 1 ? `대행사: ${cur[0]}` : `대행사: ${cur[0]} 외 ${cur.length - 1}`;
  return (
    <div ref={ref} className="relative inline-block text-left font-normal normal-case">
      <button ref={btn} type="button" onClick={(e) => { e.stopPropagation(); toggleOpen(); }}
        className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-xs ${active ? "border-primary bg-primary text-white" : "border-outline-variant bg-white text-on-surface-variant hover:bg-surface-container-low"}`}>
        <Icon name="filter_alt" size={14} />{label}<Icon name="arrow_drop_down" size={16} />
      </button>
      {open && (
        <div style={{ position: "fixed", left: pos!.x, ...(pos!.up != null ? { bottom: pos!.up } : { top: pos!.y }) }} className="z-50 w-48 rounded-lg border border-outline-variant bg-white p-2 text-sm text-on-surface shadow-lg" onClick={(e) => e.stopPropagation()}>
          <label className="flex cursor-pointer items-center gap-2 border-b border-outline-variant px-1 pb-1.5 font-semibold">
            <input type="checkbox" checked={!active} onChange={() => onChange(active ? null : [])} />(모두 선택)
          </label>
          <div className="max-h-60 overflow-y-auto pt-1">
            {all.map((p) => (
              <label key={p} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-surface-container-low">
                <input type="checkbox" checked={cur.includes(p)} onChange={() => toggle(p)} />{p}
              </label>
            ))}
          </div>
          <div className="mt-1 flex justify-end border-t border-outline-variant pt-1.5">
            <button type="button" className="rounded bg-primary px-3 py-1 text-xs text-white" onClick={() => setPos(null)}>확인</button>
          </div>
        </div>
      )}
    </div>
  );
}
