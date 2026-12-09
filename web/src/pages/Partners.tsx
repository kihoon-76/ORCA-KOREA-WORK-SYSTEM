import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { PageHeader, Spinner, Modal, Field, Icon } from "../components/ui";

// 거래처 관리 — 회사 이름을 하나로 통일해 두면 수입·수출현황, 정산, 자금 일정에서 같은 이름으로 모인다
type P = { id: number; name: string; type?: string; country?: string; aliases?: string; contact?: string; email?: string; phone?: string; note?: string; used: number };

const TYPE_CLS: Record<string, string> = {
  "공급사": "bg-blue-50 text-blue-700 ring-blue-200",
  "수입대행(Buyer)": "bg-violet-50 text-violet-700 ring-violet-200",
  "매수처": "bg-emerald-50 text-emerald-700 ring-emerald-200",
  "포워더·관세사": "bg-amber-50 text-amber-700 ring-amber-200",
  "기타": "bg-slate-100 text-slate-600 ring-slate-200",
};

export default function Partners() {
  const [data, setData] = useState<{ items: P[]; unregistered: { name: string; used: number }[]; types: string[] } | null>(null);
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [ed, setEd] = useState<Partial<P> | null>(null);
  const [merge, setMerge] = useState<{ from: string; to: string } | null>(null);

  function load() { api.get("/partners").then(setData); }
  useEffect(load, []);

  const rows = useMemo(() => (data?.items || []).filter((p) =>
    (!type || p.type === type) &&
    (!q || `${p.name} ${p.aliases || ""} ${p.contact || ""} ${p.country || ""}`.toLowerCase().includes(q.toLowerCase()))), [data, type, q]);

  async function save() {
    if (!ed?.name) return alert("회사 이름을 입력해 주세요");
    try {
      if (ed.id) await api.put(`/partners/${ed.id}`, ed); else await api.post("/partners", ed);
      setEd(null); load();
    } catch (e: any) { alert(e.message); }
  }
  async function remove(p: Partial<P>) {
    if (!confirm(`'${p.name}' 거래처를 목록에서 지울까요?\n(수입·수출현황에 적힌 이름은 그대로 남습니다)`)) return;
    await api.del(`/partners/${p.id}`); setEd(null); load();
  }
  async function doMerge() {
    if (!merge?.from || !merge?.to) return;
    if (!confirm(`'${merge.from}'(으)로 적힌 거래를 전부 '${merge.to}'(으)로 바꾸고 하나로 합칠까요?`)) return;
    try { await api.post("/partners/merge", merge); setMerge(null); load(); } catch (e: any) { alert(e.message); }
  }

  if (!data) return <Spinner />;
  const types = data.types;
  return (
    <div className="space-y-4">
      <PageHeader title="거래처 관리" subtitle="회사 이름을 하나로 통일해서 관리합니다. 이름을 바꾸면 수입·수출현황에 적힌 이름도 함께 바뀝니다."
        action={<div className="flex gap-2">
          <button className="btn-secondary" onClick={() => setMerge({ from: "", to: "" })}><Icon name="merge" size={18} />같은 회사 합치기</button>
          <button className="btn-primary" onClick={() => setEd({ type: "공급사" })}>+ 거래처 추가</button>
        </div>} />

      {data.unregistered.length > 0 && (
        <div className="card flex flex-wrap items-center gap-2 border-amber-200 bg-amber-50/60 p-3 text-[13px]">
          <Icon name="info" size={18} className="text-amber-600" />
          <span className="font-medium text-amber-800">거래 기록에는 있는데 거래처 목록에 없는 이름:</span>
          {data.unregistered.map((u) => (
            <button key={u.name} className="rounded border border-amber-300 bg-white px-2 py-0.5 text-amber-800 hover:bg-amber-100" onClick={() => setEd({ name: u.name, type: "공급사" })}>
              {u.name} <span className="text-amber-500">({u.used})</span> +
            </button>
          ))}
        </div>
      )}

      <div className="card">
        <div className="flex flex-wrap items-center gap-2 border-b border-outline-variant p-3">
          <div className="flex gap-1">
            {["", ...types].map((t) => (
              <button key={t || "all"} onClick={() => setType(t)}
                className={`rounded-md px-2.5 py-1 text-[13px] ${type === t ? "bg-primary font-semibold text-white" : "text-on-surface-variant hover:bg-surface-container"}`}>
                {t || "전체"} <span className="opacity-60">{t ? data.items.filter((p) => p.type === t).length : data.items.length}</span>
              </button>
            ))}
          </div>
          <div className="flex-1" />
          <input className="input !w-56" placeholder="이름·별칭·담당자 검색" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px]">
            <thead><tr>
              <th className="th">회사명</th><th className="th">구분</th><th className="th">국가</th><th className="th">다른 이름(별칭)</th>
              <th className="th">담당자</th><th className="th">연락처</th><th className="th text-right">거래 건수</th>
            </tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="cursor-pointer hover:bg-surface-container-low" onClick={() => setEd({ ...p })}>
                  <td className="td font-semibold">{p.name}</td>
                  <td className="td">{p.type && <span className={`rounded px-1.5 py-0.5 text-[12px] font-medium ring-1 ring-inset ${TYPE_CLS[p.type] || TYPE_CLS["기타"]}`}>{p.type}</span>}</td>
                  <td className="td text-on-surface-variant">{p.country || "-"}</td>
                  <td className="td text-[12px] text-on-surface-variant">{p.aliases || "-"}</td>
                  <td className="td">{p.contact || "-"}</td>
                  <td className="td text-[12px] text-on-surface-variant">{[p.email, p.phone].filter(Boolean).join(" · ") || "-"}</td>
                  <td className="td text-right tabular-nums">{p.used || "-"}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={7} className="td py-10 text-center text-on-surface-variant">거래처가 없습니다</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={!!ed} onClose={() => setEd(null)} title={ed?.id ? "거래처 수정" : "거래처 추가"}>
        {ed && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="회사명 (대표 이름)"><input className="input" value={ed.name || ""} onChange={(e) => setEd({ ...ed, name: e.target.value })} placeholder="예: PAWANPUTRA" /></Field>
              <Field label="구분">
                <select className="input" value={ed.type || ""} onChange={(e) => setEd({ ...ed, type: e.target.value })}>{types.map((t) => <option key={t}>{t}</option>)}</select>
              </Field>
              <Field label="국가"><input className="input" value={ed.country || ""} onChange={(e) => setEd({ ...ed, country: e.target.value })} /></Field>
              <Field label="담당자"><input className="input" value={ed.contact || ""} onChange={(e) => setEd({ ...ed, contact: e.target.value })} /></Field>
              <Field label="이메일"><input className="input" value={ed.email || ""} onChange={(e) => setEd({ ...ed, email: e.target.value })} /></Field>
              <Field label="전화·왓츠앱"><input className="input" value={ed.phone || ""} onChange={(e) => setEd({ ...ed, phone: e.target.value })} /></Field>
            </div>
            <Field label="다른 이름 (쉼표로 구분)"><input className="input" value={ed.aliases || ""} onChange={(e) => setEd({ ...ed, aliases: e.target.value })} placeholder="예: 혜진에스앤티, HEYJIN" /></Field>
            <Field label="메모"><textarea className="input" rows={2} value={ed.note || ""} onChange={(e) => setEd({ ...ed, note: e.target.value })} /></Field>
            {ed.id && <p className="text-[12px] text-on-surface-variant">회사명을 바꾸면 수입·수출현황에 이 이름으로 적힌 거래 {ed.used || 0}건도 함께 바뀝니다.</p>}
            <div className="flex justify-between pt-1">
              {ed.id ? <button className="btn-danger" onClick={() => remove(ed)}>삭제</button> : <span />}
              <div className="flex gap-2"><button className="btn-secondary" onClick={() => setEd(null)}>취소</button><button className="btn-primary" onClick={save}>저장</button></div>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!merge} onClose={() => setMerge(null)} title="같은 회사 합치기">
        {merge && (
          <div className="space-y-3">
            <p className="text-[13px] text-on-surface-variant">같은 회사가 다른 이름으로 여러 번 등록된 경우, 하나로 합칩니다. 없어지는 이름은 별칭으로 남습니다.</p>
            <Field label="없앨 이름">
              <select className="input" value={merge.from} onChange={(e) => setMerge({ ...merge, from: e.target.value })}>
                <option value="">선택</option>
                {[...data.items.map((p) => p.name), ...data.unregistered.map((u) => u.name)].map((n) => <option key={n}>{n}</option>)}
              </select>
            </Field>
            <Field label="남길 이름 (대표)">
              <select className="input" value={merge.to} onChange={(e) => setMerge({ ...merge, to: e.target.value })}>
                <option value="">선택</option>
                {data.items.filter((p) => p.name !== merge.from).map((p) => <option key={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <div className="flex justify-end gap-2"><button className="btn-secondary" onClick={() => setMerge(null)}>취소</button><button className="btn-primary" disabled={!merge.from || !merge.to} onClick={doMerge}>합치기</button></div>
          </div>
        )}
      </Modal>
    </div>
  );
}
