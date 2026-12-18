import { ReactNode, useEffect, useRef, useState } from "react";
import { api, getToken } from "../api";
import { Icon, Spinner } from "./ui";

// ─────────────────────────────────────────────────────────────
// 보고서 공통 양식 (주간·출장·미팅·기타 보고 모두 같은 A4 문서 형태로 보여준다)
// 화면 미리보기와 PDF 저장(인쇄)이 같은 모양이 되도록 스타일을 인라인 CSS로 둔다.
// ─────────────────────────────────────────────────────────────

export type ReportKind = "weekly" | "trip" | "meeting" | "other";

export const KIND_INFO: Record<ReportKind, { label: string; doctype: string; prefix: string; icon: string }> = {
  weekly: { label: "주간보고", doctype: "주간 업무 보고서", prefix: "WKR", icon: "event_note" },
  trip: { label: "출장보고", doctype: "출장 결과 보고서", prefix: "TRP", icon: "flight_takeoff" },
  meeting: { label: "미팅보고", doctype: "미팅 결과 보고서", prefix: "MTG", icon: "groups" },
  other: { label: "기타보고", doctype: "업무 보고서", prefix: "RPT", icon: "description" },
};

// 문서번호: 접두어-YYYYMMDD-일련번호(3자리)
export function docNo(kind: ReportKind, date: string, id: number | string): string {
  const d = (date || "").slice(0, 10).replace(/-/g, "") || "00000000";
  return `${KIND_INFO[kind].prefix}-${d}-${String(id).padStart(3, "0")}`;
}

export interface SignCell { role: string; name?: string; status?: string; date?: string }
export interface ReportSection { title: string; body?: string; content?: ReactNode }
export interface ReportDocData {
  kind: ReportKind;
  title: string;
  docNo: string;
  writtenDate: string;
  author: string;
  department?: string;
  meta: [string, string][];          // 개요 표 (2칸씩 배치)
  summary?: string;                   // 요약 박스
  sections: ReportSection[];
  sign?: SignCell[];                  // 결재란
}

const STATUS_KO: Record<string, string> = { approved: "승인", rejected: "반려", pending: "대기", submitted: "상신", draft: "작성중", cancelled: "취소" };

const DOC_CSS = `
.rdoc { font-family: 'Pretendard','Noto Sans KR',sans-serif; color:#111; background:#fff; width:210mm; min-height:297mm; padding:16mm 15mm; box-sizing:border-box; font-size:12.5px; line-height:1.6; }
.rdoc * { box-sizing:border-box; }
.rdoc .hdr { display:flex; justify-content:space-between; align-items:flex-end; border-bottom:2px solid #111; padding-bottom:6px; }
.rdoc .hdr img { height:30px; }
.rdoc .hdr .co { font-size:10.5px; color:#555; text-align:right; line-height:1.4; }
.rdoc .trow { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; margin:16px 0 12px; }
.rdoc .doctype { font-size:11px; color:#555; letter-spacing:.08em; }
.rdoc h1 { font-size:21px; margin:2px 0 0; font-weight:700; line-height:1.35; }
.rdoc .docno { font-size:10.5px; color:#555; margin-top:4px; }
.rdoc table.sign { border-collapse:collapse; font-size:10.5px; flex-shrink:0; }
.rdoc table.sign td { border:1px solid #888; width:72px; text-align:center; padding:0 2px; }
.rdoc table.sign tr:first-child td { background:#eee; height:22px; }
.rdoc table.sign tr:nth-child(2) td { height:40px; font-size:11.5px; }
.rdoc table.sign tr:nth-child(3) td { height:18px; font-size:9.5px; color:#666; }
.rdoc table.meta { width:100%; border-collapse:collapse; margin-bottom:14px; }
.rdoc table.meta th { background:#f0f0f0; border:1px solid #bbb; width:15%; text-align:left; padding:5px 8px; font-weight:600; }
.rdoc table.meta td { border:1px solid #bbb; padding:5px 8px; width:35%; }
.rdoc h2 { font-size:14px; margin:16px 0 6px; padding:4px 0 4px 8px; border-left:4px solid #111; background:#f5f5f5; }
.rdoc .summary { border:1px solid #111; padding:9px 12px; white-space:pre-wrap; }
.rdoc .body { white-space:pre-wrap; padding:2px 2px; }
.rdoc .foot { margin-top:22px; border-top:1px solid #ccc; padding-top:6px; font-size:10px; color:#777; display:flex; justify-content:space-between; }
@media print { @page { size:A4; margin:0; } body { margin:0; } .rdoc { width:auto; min-height:auto; } }
`;

export function ReportDoc({ data }: { data: ReportDocData }) {
  const info = KIND_INFO[data.kind];
  const sign: SignCell[] = data.sign && data.sign.length ? data.sign : [{ role: "작성", name: data.author }, { role: "검토" }, { role: "승인" }];
  const meta = data.meta.filter(([, v]) => v);
  const pairs: [string, string][][] = [];
  for (let i = 0; i < meta.length; i += 2) pairs.push(meta.slice(i, i + 2));
  return (
    <div className="rdoc">
      <style>{DOC_CSS}</style>
      <div className="hdr">
        <img src="/orca-logo.png" alt="ORCA KOREA" />
        <div className="co">주식회사 오르카코리아 · ORCA KOREA Co., Ltd.<br />사내 보고서 · 대외비</div>
      </div>
      <div className="trow">
        <div>
          <div className="doctype">{info.doctype}</div>
          <h1>{data.title}</h1>
          <div className="docno">문서번호 {data.docNo} · 작성일 {data.writtenDate}</div>
        </div>
        <table className="sign"><tbody>
          <tr>{sign.map((s, i) => <td key={i}>{s.role}</td>)}</tr>
          <tr>{sign.map((s, i) => <td key={i}>{s.name || ""}{s.status && s.status !== "approved" && s.name ? <div style={{ fontSize: 9.5, color: "#666" }}>{STATUS_KO[s.status] || s.status}</div> : null}</td>)}</tr>
          <tr>{sign.map((s, i) => <td key={i}>{s.date ? s.date.slice(5, 10).replace("-", "/") : ""}</td>)}</tr>
        </tbody></table>
      </div>
      <table className="meta"><tbody>
        <tr><th>작성자</th><td>{data.author}{data.department ? ` (${data.department})` : ""}</td><th>보고 구분</th><td>{info.label}</td></tr>
        {pairs.map((p, i) => (
          <tr key={i}>
            <th>{p[0][0]}</th><td colSpan={p[1] ? 1 : 3}>{p[0][1]}</td>
            {p[1] && <><th>{p[1][0]}</th><td>{p[1][1]}</td></>}
          </tr>
        ))}
      </tbody></table>
      {data.summary && <><h2>요약</h2><div className="summary">{data.summary}</div></>}
      {data.sections.filter((s) => s.content || (s.body || "").trim()).map((s, i) => (
        <div key={i}>
          <h2>{i + 1}. {s.title}</h2>
          {s.content ? s.content : <div className="body">{s.body}</div>}
        </div>
      ))}
      <div className="foot"><span>ORCA KOREA · {data.docNo}</span><span>본 문서는 ORCA KOREA ERP에서 출력되었습니다.</span></div>
    </div>
  );
}

// 양식 문서를 새 창에 띄워 PDF로 저장(인쇄)한다.
export function printReportDoc(el: HTMLElement | null, fileTitle: string) {
  if (!el) return;
  const w = window.open("", "_blank");
  if (!w) return alert("팝업이 차단되었습니다. 브라우저에서 팝업을 허용해 주세요.");
  const base = window.location.origin;
  w.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><base href="${base}/"><title>${fileTitle}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard/dist/web/static/pretendard.css"></head><body style="margin:0">${el.innerHTML}</body></html>`);
  w.document.close();
  w.onload = () => { w.focus(); w.print(); };
  setTimeout(() => { try { w.focus(); w.print(); } catch { /* 무시 */ } }, 800);
}

// 첨부파일 중 가장 최근 PDF 1개의 id (없으면 null). 주간·출장보고 미리보기에 쓴다.
// undefined = 아직 조회 중
export function useLatestPdf(entityType: string, entityId: number | null | undefined): number | null | undefined {
  const [fid, setFid] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (!entityId) { setFid(null); return; }
    let stop = false;
    setFid(undefined);
    api.get(`/files/list?entity_type=${entityType}&entity_id=${entityId}`)
      .then((r) => {
        const pdfs = (r.items || []).filter((f: any) => /\.pdf$/i.test(f.file_name || "") || /pdf/.test(f.content_type || f.mime_type || ""));
        pdfs.sort((a: any, b: any) => (b.created_at || "").localeCompare(a.created_at || "") || b.id - a.id);
        if (!stop) setFid(pdfs[0]?.id ?? null);
      })
      .catch(() => { if (!stop) setFid(null); });
    return () => { stop = true; };
  }, [entityType, entityId]);
  return fid;
}

// ─────────────────────────────────────────────────────────────
// 보고서 뷰어: 양식 문서 또는 첨부 PDF를 큰 창에서 미리보기
// ─────────────────────────────────────────────────────────────
export function ReportViewer({ open, onClose, title, doc, pdfFileId, actions, below }: {
  open: boolean; onClose: () => void; title: string;
  doc?: ReportDocData;              // 양식 문서로 보여줄 때
  pdfFileId?: number | null;        // 업로드한 PDF를 보여줄 때
  actions?: ReactNode;              // 상단 오른쪽 추가 버튼 (수정, 결재 등)
  below?: ReactNode;                // 문서 아래 영역 (첨부파일, 결재 의견 등)
}) {
  const docRef = useRef<HTMLDivElement>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfErr, setPdfErr] = useState("");
  // PDF와 양식이 둘 다 있으면 기본은 첨부 PDF(실제 보고서), 버튼으로 양식 보기 전환
  const [showDoc, setShowDoc] = useState(false);
  useEffect(() => { setShowDoc(false); }, [pdfFileId]);
  const showPdf = !!pdfFileId && !showDoc;

  useEffect(() => {
    if (!open || !pdfFileId) return;
    let url: string | null = null;
    setPdfUrl(null); setPdfErr("");
    const token = getToken();
    fetch(`/api/files/download/${pdfFileId}?inline=1`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then(async (res) => {
        if (!res.ok) throw new Error("파일을 불러오지 못했습니다");
        const blob = await res.blob();
        url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: "application/pdf" }));
        setPdfUrl(url);
      })
      .catch((e) => setPdfErr(e.message));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [open, pdfFileId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-900/60" onClick={onClose}>
      <div className="flex items-center justify-between gap-3 bg-white px-5 py-3 shadow" onClick={(e) => e.stopPropagation()}>
        <div className="flex min-w-0 items-center gap-2">
          <Icon name="picture_as_pdf" className="text-red-600" />
          <h2 className="headline truncate text-[15px] font-bold text-on-surface">{title}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          {pdfFileId && doc && (
            <button className="btn-secondary" onClick={() => setShowDoc(!showDoc)}>
              <Icon name={showDoc ? "picture_as_pdf" : "article"} size={18} /> {showDoc ? "첨부 PDF 보기" : "입력 내용 보기"}
            </button>
          )}
          {doc && !showPdf && <button className="btn-secondary" onClick={() => printReportDoc(docRef.current, title)}><Icon name="print" size={18} /> PDF 저장</button>}
          {pdfUrl && showPdf && <a className="btn-secondary" href={pdfUrl} target="_blank" rel="noreferrer"><Icon name="open_in_new" size={18} /> 새 창</a>}
          <button onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container"><Icon name="close" /></button>
        </div>
      </div>
      <div className="flex-1 overflow-auto p-6" onClick={(e) => e.stopPropagation()}>
        {showPdf ? (
          pdfErr ? <p className="mx-auto max-w-lg rounded-lg bg-white p-6 text-center text-sm text-red-600">{pdfErr}</p>
            : !pdfUrl ? <div className="mx-auto max-w-lg rounded-lg bg-white"><Spinner /></div>
              : <iframe title={title} src={`${pdfUrl}#view=FitH&zoom=page-width`} className="mx-auto block h-[calc(100vh-150px)] w-full max-w-[1100px] rounded bg-white shadow-xl" />
        ) : doc ? (
          <div className="mx-auto w-fit shadow-xl" ref={docRef}><ReportDoc data={doc} /></div>
        ) : null}
        {below && <div className="mx-auto mt-4 max-w-[210mm] rounded-lg bg-white p-5 shadow">{below}</div>}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// 보고서 목록 공통 표: 모든 탭이 같은 열 구성을 쓴다
// ─────────────────────────────────────────────────────────────
export interface ReportRow {
  key: string | number;
  docNo: string;
  date: string;
  title: string;
  party?: string;       // 상대 회사 / 출장지 / 주차
  author?: string;
  summary?: string;
  status?: ReactNode;
  hasPdf?: boolean;
  onOpen: () => void;
  extra?: ReactNode;    // 행 오른쪽 작은 버튼 (수정, 삭제 등)
}

export function ReportTable({ rows, partyLabel }: { rows: ReportRow[]; partyLabel: string }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[900px]">
        <thead><tr>
          <th className="th w-[150px]">문서번호</th>
          <th className="th w-[96px]">일자</th>
          <th className="th">제목</th>
          <th className="th w-[160px]">{partyLabel}</th>
          <th className="th w-[80px]">작성자</th>
          <th className="th w-[80px]">상태</th>
          <th className="th w-[120px] text-right"></th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="cursor-pointer border-b border-outline-variant/60 last:border-0 hover:bg-surface-container-low" onClick={r.onOpen}>
              <td className="td font-mono text-[11.5px] text-on-surface-variant whitespace-nowrap">{r.docNo}</td>
              <td className="td font-mono text-[12px] whitespace-nowrap">{r.date}</td>
              <td className="td">
                <div className="flex items-center gap-1.5 font-medium">
                  <Icon name="picture_as_pdf" size={16} className="shrink-0 text-red-600" />
                  <span className="truncate">{r.title}</span>
                </div>
                {r.summary && <div className="mt-0.5 line-clamp-1 text-[12px] text-on-surface-variant">{r.summary}</div>}
              </td>
              <td className="td text-[12.5px]">{r.party || "-"}</td>
              <td className="td whitespace-nowrap">{r.author || "-"}</td>
              <td className="td">{r.status ?? "-"}</td>
              <td className="td whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                <span className="space-x-2">{r.extra}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
