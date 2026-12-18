import { useEffect, useState } from "react";
import { api, getToken } from "../api";
import { useAuth, ROLE_LABEL } from "../auth";
import { PageHeader, Spinner, Empty, Modal, Field, Badge, FileManager } from "../components/ui";
import { mondayOf, weekLabel } from "../week";
import { ReportTable, ReportViewer, ReportRow, docNo, ReportDocData, useLatestPdf } from "../components/ReportDoc";

export default function WeeklyReports() {
  const { user } = useAuth();
  const isReporter = user!.role !== "ceo" && user!.role !== "admin";
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<{ id: number | "new"; weekStart: string } | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);

  const thisWeek = mondayOf();
  const myThisWeek = items.find((w) => w.user_id === user!.id && w.week_start === thisWeek);

  function load() {
    setLoading(true);
    api.get(`/weekly${isReporter ? "?mine=1" : ""}`).then((r) => setItems(r.items || [])).finally(() => setLoading(false));
  }
  useEffect(load, []);

  // 등록 버튼: 이번 주 보고가 작성중/반려면 그 보고를 열고, 없거나 이미 상신됐으면 새로 작성(주차 선택 가능)
  function openNew() {
    if (myThisWeek && (myThisWeek.status === "draft" || myThisWeek.status === "rejected")) {
      setEdit({ id: myThisWeek.id, weekStart: thisWeek });
      return;
    }
    setEdit({ id: "new", weekStart: myThisWeek ? "" : thisWeek });
  }
  const myWeeks = items.filter((w) => w.user_id === user!.id);

  return (
    <div>
      <PageHeader
        title="주간보고"
        subtitle={isReporter ? "매주 진행사항·완료사항을 작성해 대표이사에게 상신 (마감: 금요일 17:00) · 행을 클릭하면 PDF로 미리봅니다" : "담당자별 주간 업무 보고 검토 및 결재 · 행을 클릭하면 PDF로 미리봅니다"}
        action={isReporter ? <button className="btn-primary" onClick={openNew}>+ 주간보고 등록</button> : undefined}
      />

      {loading ? <Spinner /> : items.length === 0 ? (
        <Empty text={isReporter ? "작성한 주간결산 보고가 없습니다" : "상신된 주간결산 보고가 없습니다"} icon="event_note" />
      ) : (
        <ReportTable partyLabel="주차" rows={items.map((w): ReportRow => {
          const editable = w.user_id === user!.id && (w.status === "draft" || w.status === "rejected");
          return {
            key: w.id,
            docNo: docNo("weekly", w.week_start, w.id),
            date: (w.submitted_at || w.updated_at || w.created_at || w.week_start || "").slice(0, 10),
            title: `주간 업무 보고 — ${w.user_name || ""}`,
            party: w.week_label || weekLabel(w.week_start),
            author: w.user_name,
            summary: (w.completed || w.progress || "").split("\n")[0],
            status: <Badge value={w.status} />,
            onOpen: () => setDetailId(w.id),
            extra: editable ? <button className="text-xs text-brand-600 hover:underline" onClick={() => setEdit({ id: w.id, weekStart: w.week_start })}>수정/상신</button> : null,
          };
        })} />
      )}

      {edit !== null && (
        <EditModal
          id={edit.id}
          weekStart={edit.weekStart}
          myWeeks={myWeeks}
          onClose={() => setEdit(null)}
          onSaved={() => { setEdit(null); load(); }}
        />
      )}
      {detailId !== null && (
        <DetailModal id={detailId} role={user!.role} userId={user!.id} onClose={() => { setDetailId(null); load(); }} />
      )}
    </div>
  );
}

function EditModal({ id, weekStart: initialWeek, myWeeks, onClose, onSaved }: { id: number | "new"; weekStart: string; myWeeks: any[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>({ progress: "", completed: "" });
  const [weekStart, setWeekStart] = useState(initialWeek);
  const [pdf, setPdf] = useState<File | null>(null);
  const isNew = id === "new";
  const sameWeek = isNew && weekStart ? myWeeks.find((w) => w.week_start === weekStart) : null;
  const locked = !!sameWeek && (sameWeek.status === "submitted" || sameWeek.status === "approved");
  const [reportId, setReportId] = useState<number | null>(typeof id === "number" ? id : null);
  const [loading, setLoading] = useState(typeof id === "number");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof id === "number") {
      api.get(`/weekly/${id}`).then((r) => {
        setF({ progress: r.item.progress || "", completed: r.item.completed || "" });
      }).finally(() => setLoading(false));
    }
  }, [id]);

  async function uploadPdf(rid: number) {
    if (!pdf) return;
    const fd = new FormData();
    fd.append("file", pdf);
    fd.append("entity_type", "weekly_report");
    fd.append("entity_id", String(rid));
    fd.append("category", "weekly");
    const token = getToken();
    const res = await fetch("/api/files/upload", { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd });
    if (!res.ok) throw new Error("보고서 PDF 업로드에 실패했습니다");
    setPdf(null);
  }

  async function saveDraft(): Promise<number | null> {
    if (!weekStart) { alert("보고 주차를 선택하세요"); return null; }
    if (locked) { alert("선택한 주차는 이미 상신된 보고가 있습니다"); return null; }
    setBusy(true);
    try {
      const r = await api.post("/weekly", {
        week_start: weekStart,
        week_label: weekLabel(weekStart),
        progress: f.progress,
        completed: f.completed,
      });
      await uploadPdf(r.item.id);
      setReportId(r.item.id);
      return r.item.id;
    } catch (e: any) { alert(e.message); return null; }
    finally { setBusy(false); }
  }

  async function submit() {
    const rid = (reportId && !pdf) ? reportId : await saveDraft();
    if (!rid) return;
    if (!confirm("대표이사에게 결재 상신하시겠습니까? 상신 후에는 수정할 수 없습니다.")) return;
    setBusy(true);
    try { await api.post(`/weekly/${rid}/submit`); onSaved(); }
    catch (e: any) { alert(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} title={weekStart ? `주간보고 등록 (${weekLabel(weekStart)})` : "주간보고 등록"} wide>
      {loading ? <Spinner /> : (
        <div className="space-y-3">
          {isNew && !reportId && (
            <Field label="보고 주차 (해당 주의 아무 날짜나 선택)">
              <input type="date" className="input" value={weekStart} onChange={(e) => setWeekStart(e.target.value ? mondayOf(new Date(e.target.value + "T00:00:00")) : "")} />
              {weekStart && <p className={`mt-1 text-xs ${locked ? "text-red-600" : "text-slate-500"}`}>{weekLabel(weekStart)}{locked ? " · 이미 상신된 주차입니다" : sameWeek ? " · 작성중인 보고를 이어서 저장합니다" : ""}</p>}
            </Field>
          )}
          <Field label="보고서 파일 (PDF)">
            <input type="file" accept="application/pdf,.pdf" className="input" onChange={(e) => setPdf(e.target.files?.[0] || null)} />
            <p className="mt-1 text-xs text-slate-500">첨부한 PDF가 목록에서 미리보기로 열립니다.</p>
          </Field>
          <Field label="진행사항">
            <textarea className="input" rows={5} placeholder="이번 주 진행 중인 업무를 작성하세요"
              value={f.progress} onChange={(e) => setF({ ...f, progress: e.target.value })} />
          </Field>
          <Field label="완료사항">
            <textarea className="input" rows={5} placeholder="이번 주 완료한 업무를 작성하세요"
              value={f.completed} onChange={(e) => setF({ ...f, completed: e.target.value })} />
          </Field>

          {reportId ? (
            <FileManager entityType="weekly_report" entityId={reportId} category="weekly" label="첨부파일" />
          ) : (
            <p className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-500">먼저 [임시저장]을 하면 첨부파일을 추가할 수 있습니다.</p>
          )}

          <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-700">상신 시 대표이사 결재함으로 전달되며, 대표이사가 의견과 함께 승인/반려합니다.</p>
          <div className="flex justify-end gap-2 pt-1">
            <button className="btn-secondary" onClick={onClose} disabled={busy}>닫기</button>
            <button className="btn-secondary" onClick={saveDraft} disabled={busy || locked}>임시저장</button>
            <button className="btn-primary" onClick={submit} disabled={busy || locked}>결재 상신</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function DetailModal({ id, role, userId, onClose }: { id: number; role: string; userId: number; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const pdfId = useLatestPdf("weekly_report", id);

  function load() { api.get(`/weekly/${id}`).then(setData); }
  useEffect(load, [id]);

  async function act(action: "approve" | "reject") {
    if (!data?.approval) return;
    setBusy(true);
    try { await api.post(`/approvals/${data.approval.id}/action`, { action, comment }); setComment(""); load(); }
    catch (e: any) { alert(e.message); }
    finally { setBusy(false); }
  }

  if (!data || pdfId === undefined) return <Modal open onClose={onClose} title="주간 업무 보고"><Spinner /></Modal>;
  const w = data.item;
  const ap = data.approval;
  const currentStep = data.steps.find((s: any) => s.step_order === ap?.current_step);
  const canAct = ap && ap.status === "pending" && currentStep && currentStep.approver_role === role;
  const dn = docNo("weekly", w.week_start, w.id);

  const doc: ReportDocData = {
    kind: "weekly",
    title: `주간 업무 보고 (${w.week_label || weekLabel(w.week_start)})`,
    docNo: dn,
    writtenDate: (w.submitted_at || w.updated_at || w.created_at || w.week_start || "").slice(0, 10),
    author: w.user_name,
    department: w.user_department || "",
    meta: [["보고 주차", w.week_label || weekLabel(w.week_start)], ["진행 상태", ({ draft: "작성중", pending: "결재중", submitted: "상신완료", approved: "승인", rejected: "반려" } as any)[w.status] || w.status]],
    sections: [
      { title: "진행사항", body: w.progress || "-" },
      { title: "완료사항", body: w.completed || "-" },
      ...(data.steps || []).filter((s: any) => s.comment).map((s: any) => ({ title: `결재 의견 (${ROLE_LABEL[s.approver_role] || s.approver_role})`, body: s.comment })),
    ],
    sign: [
      { role: "작성", name: w.user_name, date: (w.updated_at || "").slice(0, 10) },
      ...((data.steps || []).map((s: any) => ({ role: ROLE_LABEL[s.approver_role] || s.approver_role, name: s.status === "approved" ? s.approver_name : (s.status === "rejected" ? `${s.approver_name || ""}` : ""), status: s.status, date: s.acted_at || "" }))),
    ],
  };

  return (
    <ReportViewer open onClose={onClose} title={`${dn} · ${w.user_name} 주간 업무 보고`} doc={doc} pdfFileId={pdfId}
      below={
        <div className="space-y-4">
          <FileManager entityType="weekly_report" entityId={w.id} category="weekly" label="첨부파일" />
          {canAct && (
            <div className="space-y-2 border-t border-slate-200 pt-3">
              <Field label="대표 의견"><textarea className="input" rows={2} placeholder="결재 의견을 입력하세요 (선택)" value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
              <div className="flex justify-end gap-2">
                <button className="btn-danger" onClick={() => act("reject")} disabled={busy}>반려</button>
                <button className="btn-primary" onClick={() => act("approve")} disabled={busy}>승인</button>
              </div>
            </div>
          )}
          {w.user_id === userId && w.status === "rejected" && (
            <p className="rounded-md bg-error-container px-3 py-2 text-sm text-on-error-container">반려되었습니다. 목록에서 [수정/상신]으로 다시 상신해 주세요.</p>
          )}
        </div>
      } />
  );
}
