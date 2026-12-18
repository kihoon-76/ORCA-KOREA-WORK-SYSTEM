import { useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { PageHeader, Spinner, Empty, Badge, Icon } from "../components/ui";
import { ReportTable, ReportViewer, ReportRow, docNo, ReportDocData, useLatestPdf } from "../components/ReportDoc";
import { ROLE_LABEL } from "../auth";
import { ApprovalCreateModal, ApprovalDetailModal } from "./Approvals";
import { parseTripReportContent, tripPeriod } from "../tripReport";

// 출장결과보고: 누구나 기안 → 대표이사 최종결재 (재무차장 자동 열람, 참조 지정 가능)
export default function TripReports() {
  const { user } = useAuth();
  const [tab, setTab] = useState<"all" | "mine">("all");
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [editItem, setEditItem] = useState<any>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [viewId, setViewId] = useState<number | null>(null);

  function load() {
    setLoading(true);
    api.get(`/approvals?doc_type=trip_report${tab === "mine" ? "&mine=1" : ""}`)
      .then((r) => setItems(r.items || []))
      .finally(() => setLoading(false));
  }
  useEffect(load, [tab]);

  return (
    <div>
      <PageHeader title="출장보고" subtitle="누구나 기안 → 대표이사 최종결재 · 재무차장 자동 열람 · 행을 클릭하면 PDF로 미리봅니다"
        action={<button className="btn-primary" onClick={() => setCreating(true)}>+ 출장보고 기안</button>} />

      <div className="mb-4 flex w-fit gap-1 rounded-lg bg-slate-200 p-1 text-sm">
        {[["all", "전체"], ["mine", "내 기안"]].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k as any)}
            className={`rounded-md px-3 py-1.5 font-medium ${tab === k ? "bg-white shadow text-brand-700" : "text-slate-600"}`}>{l}</button>
        ))}
      </div>

      {loading ? <Spinner /> : items.length === 0 ? (
        <Empty text={tab === "mine" ? "기안한 출장결과보고가 없습니다" : "열람 가능한 출장결과보고가 없습니다"} icon="flight_takeoff" />
      ) : (
        <ReportTable partyLabel="출장지 · 기간" rows={items.map((t): ReportRow => {
          const p = parseTripReportContent(t.content || "");
          return {
            key: t.id,
            docNo: docNo("trip", t.created_at, t.id),
            date: (t.created_at || "").slice(0, 10),
            title: t.title,
            party: [p.destination, tripPeriod(p)].filter(Boolean).join(" · "),
            author: t.requester_name,
            summary: (p.results || p.purpose || "").split("\n")[0],
            status: <Badge value={t.status} />,
            onOpen: () => setViewId(t.id),
            extra: <button className="text-xs text-brand-600 hover:underline" onClick={() => setDetailId(t.id)}>결재</button>,
          };
        })} />
      )}

      {(creating || editItem) && (
        <ApprovalCreateModal docType="trip_report" editItem={editItem}
          onClose={() => { setCreating(false); setEditItem(null); }}
          onSaved={() => { setCreating(false); setEditItem(null); load(); }} />
      )}
      {viewId !== null && (
        <TripViewer id={viewId} onClose={() => setViewId(null)} onApproval={() => { setDetailId(viewId); setViewId(null); }} />
      )}
      {detailId !== null && (
        <ApprovalDetailModal id={detailId} role={user!.role} meId={user!.id}
          onClose={() => { setDetailId(null); load(); }}
          onEdit={(item) => { setDetailId(null); setEditItem({ ...item, viewer_ids: item.viewer_ids || [] }); }} />
      )}
    </div>
  );
}

function TripViewer({ id, onClose, onApproval }: { id: number; onClose: () => void; onApproval: () => void }) {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState("");
  const pdfId = useLatestPdf("approval", id);
  useEffect(() => { api.get(`/approvals/${id}`).then(setData).catch((e: any) => setErr(e.message || "열람할 수 없습니다")); }, [id]);
  if (err) return <ReportViewer open onClose={onClose} title="열람 불가" below={<p className="text-sm text-amber-700">🔒 {err}</p>} />;
  if (!data || pdfId === undefined) return <ReportViewer open onClose={onClose} title="출장 결과 보고" below={<Spinner />} />;
  const t = data.item || data.approval || data;
  const p = parseTripReportContent(t.content || "");
  const dn = docNo("trip", t.created_at, t.id);
  const steps: any[] = data.steps || [];
  const doc: ReportDocData = {
    kind: "trip",
    title: t.title,
    docNo: dn,
    writtenDate: (t.created_at || "").slice(0, 10),
    author: t.requester_name || "",
    department: t.requester_department || "",
    meta: [
      ["출장지", p.destination || ""], ["출장 기간", tripPeriod(p)],
      ["방문처 / 면담자", p.counterpart || ""], ["동행자", p.companions || ""],
      ["출장 비용", t.amount != null ? `${t.currency || "KRW"} ${Number(t.amount).toLocaleString()}` : ""],
    ],
    summary: p.results || "",
    sections: [
      { title: "출장 목적", body: p.purpose },
      { title: "주요 활동 및 협의 내용", body: p.activities },
      { title: "후속 조치사항", body: p.followup },
      ...steps.filter((s) => s.comment).map((s) => ({ title: `결재 의견 (${ROLE_LABEL[s.approver_role] || s.approver_role})`, body: s.comment })),
    ],
    sign: [
      { role: "기안", name: t.requester_name, date: (t.created_at || "").slice(0, 10) },
      ...steps.map((s) => ({ role: ROLE_LABEL[s.approver_role] || s.approver_role, name: s.status === "approved" || s.status === "rejected" ? s.approver_name : "", status: s.status, date: s.acted_at || "" })),
    ],
  };
  return (
    <ReportViewer open onClose={onClose} title={`${dn} · ${t.title}`} doc={doc} pdfFileId={pdfId}
      actions={<button className="btn-secondary" onClick={onApproval}><Icon name="approval" size={18} /> 결재·첨부</button>} />
  );
}
