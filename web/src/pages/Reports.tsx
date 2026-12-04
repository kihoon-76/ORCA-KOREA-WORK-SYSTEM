import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { PageHeader, Spinner, Empty, Modal, Field } from "../components/ui";
import WeeklyReports from "./WeeklyReports";
import TripReports from "./TripReports";

// 보고서 통합 화면: 주간보고 / 출장보고 / 미팅보고 / 기타보고를 한 메뉴에서 탭으로 나눠 본다.
// 주간·출장보고는 기존 화면(결재 흐름 포함)을 그대로 쓰고, 미팅·기타보고는 PDF 등 보고서 파일을 올려 목록으로 관리한다.
type TabKey = "weekly" | "trip" | "meeting" | "other";
const TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: "weekly", label: "주간보고", icon: "event_note" },
  { key: "trip", label: "출장보고", icon: "flight_takeoff" },
  { key: "meeting", label: "미팅보고", icon: "groups" },
  { key: "other", label: "기타보고", icon: "description" },
];

export default function Reports() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab") as TabKey | null;
  const tab: TabKey = TABS.some((t) => t.key === raw) ? (raw as TabKey) : "weekly";

  return (
    <div>
      <div className="mb-6 flex w-fit flex-wrap gap-1 rounded-lg bg-slate-200 p-1 text-sm">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setParams({ tab: t.key }, { replace: true })}
            className={`flex items-center gap-1.5 rounded-md px-4 py-2 font-medium ${tab === t.key ? "bg-white shadow text-brand-700" : "text-slate-600"}`}>
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>{t.icon}</span>{t.label}
          </button>
        ))}
      </div>
      {tab === "weekly" && <WeeklyReports />}
      {tab === "trip" && <TripReports />}
      {tab === "meeting" && <DocReports kind="meeting" />}
      {tab === "other" && <DocReports kind="other" />}
    </div>
  );
}

// ---- 미팅보고 / 기타보고 (파일 업로드형 보고서) ----
// 저장: 첨부파일(attachments) 테이블을 그대로 사용 — entity_type "report", entity_id 1(미팅)/2(기타), category = kind.
// 제목·날짜·상대 회사·요약·작성자는 description 칸에 JSON으로 저장한다 (DB 구조 변경 없음).
const KIND_META = {
  meeting: { id: 1, title: "미팅보고", subtitle: "거래처·공급사 미팅 결과 보고서를 올리고 함께 봅니다", partnerLabel: "상대 회사", icon: "groups" },
  other: { id: 2, title: "기타보고", subtitle: "구매품의서·검토 보고서 등 분류가 애매한 보고서를 올립니다", partnerLabel: "관련 거래처 (선택)", icon: "description" },
} as const;

interface ReportMeta { title: string; date: string; partner: string; summary: string; author: string }

function parseMeta(desc: string | null, fileName: string): ReportMeta {
  try {
    const m = JSON.parse(desc || "");
    if (m && typeof m === "object" && m.title) return { title: m.title, date: m.date || "", partner: m.partner || "", summary: m.summary || "", author: m.author || "" };
  } catch { /* 예전 형식이면 아래 기본값 */ }
  return { title: fileName, date: "", partner: "", summary: desc || "", author: "" };
}

function DocReports({ kind }: { kind: "meeting" | "other" }) {
  const meta = KIND_META[kind];
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState("");

  function load() {
    setLoading(true);
    api.get(`/files/list?entity_type=report&entity_id=${meta.id}&category=${kind}`)
      .then((r) => setItems(r.items || []))
      .finally(() => setLoading(false));
  }
  useEffect(load, [kind]);

  const rows = items
    .map((f) => ({ f, m: parseMeta(f.description, f.file_name) }))
    .filter(({ m }) => !q || `${m.title} ${m.partner} ${m.summary} ${m.author}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (b.m.date || b.f.created_at || "").localeCompare(a.m.date || a.f.created_at || ""));

  async function remove(id: number, title: string) {
    if (!window.confirm(`"${title}" 보고서를 삭제할까요? 삭제하면 되돌릴 수 없습니다.`)) return;
    await api.del(`/files/${id}`);
    load();
  }

  return (
    <div>
      <PageHeader title={meta.title} subtitle={meta.subtitle}
        action={<button className="btn-primary" onClick={() => setCreating(true)}>+ {meta.title} 올리기</button>} />

      <input className="input mb-4 max-w-sm" placeholder="제목·거래처·요약·작성자 검색" value={q} onChange={(e) => setQ(e.target.value)} />

      {loading ? <Spinner /> : rows.length === 0 ? (
        <Empty text={q ? "검색 결과가 없습니다" : `등록된 ${meta.title}가 없습니다`} icon={meta.icon} />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[820px]">
            <thead><tr className="bg-slate-50">
              <th className="th">날짜</th><th className="th">제목</th><th className="th">{kind === "meeting" ? "상대 회사" : "관련 거래처"}</th>
              <th className="th">요약</th><th className="th">작성자</th><th className="th"></th>
            </tr></thead>
            <tbody>
              {rows.map(({ f, m }) => (
                <tr key={f.id}>
                  <td className="td font-mono text-xs whitespace-nowrap">{m.date || (f.created_at || "").slice(0, 10)}</td>
                  <td className="td font-medium">{m.title}</td>
                  <td className="td">{m.partner || "-"}</td>
                  <td className="td max-w-[360px] text-sm text-slate-500 whitespace-pre-line">{m.summary || "-"}</td>
                  <td className="td whitespace-nowrap">{m.author || "-"}</td>
                  <td className="td text-right whitespace-nowrap space-x-2">
                    <button className="text-xs text-brand-600 hover:underline" onClick={() => api.preview(f.id)}>열기</button>
                    <button className="text-xs text-brand-600 hover:underline" onClick={() => api.download(f.id, f.file_name)}>다운로드</button>
                    <button className="text-xs text-red-600 hover:underline" onClick={() => remove(f.id, m.title)}>삭제</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating && <UploadReportModal kind={kind} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load(); }} />}
    </div>
  );
}

function UploadReportModal({ kind, onClose, onSaved }: { kind: "meeting" | "other"; onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth();
  const meta = KIND_META[kind];
  const today = new Date().toISOString().slice(0, 10);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(today);
  const [partner, setPartner] = useState("");
  const [summary, setSummary] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    if (!title.trim()) return setErr("제목을 입력해 주세요");
    if (!file) return setErr("보고서 파일을 선택해 주세요");
    setSaving(true); setErr("");
    try {
      const desc: ReportMeta = { title: title.trim(), date, partner: partner.trim(), summary: summary.trim(), author: user!.name };
      await api.upload(file, "report", meta.id, kind, JSON.stringify(desc));
      onSaved();
    } catch (e: any) {
      setErr(e.message || "업로드 실패");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`${meta.title} 올리기`}>
      <div className="space-y-3">
        <Field label="제목"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "meeting" ? "예) Mewah 미팅 결과 보고" : "예) 원료 구매 품의서 (12월)"} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={kind === "meeting" ? "미팅 날짜" : "작성 날짜"}><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={meta.partnerLabel}><input className="input" value={partner} onChange={(e) => setPartner(e.target.value)} placeholder="예) Mewah" /></Field>
        </div>
        <Field label="요약 (목록에 표시)"><textarea className="input min-h-[90px]" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="결론 1~2줄" /></Field>
        <Field label="보고서 파일 (PDF 권장)"><input type="file" className="input" onChange={(e) => setFile(e.target.files?.[0] || null)} /></Field>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button className="btn-secondary" onClick={onClose}>취소</button>
          <button className="btn-primary" disabled={saving} onClick={save}>{saving ? "올리는 중..." : "올리기"}</button>
        </div>
      </div>
    </Modal>
  );
}
