import { Fragment, useEffect, useRef, useState } from "react";
import { api, getToken } from "../api";
import { PageHeader, Spinner, Empty, Modal, Field, useList } from "../components/ui";
import { SPEC_ITEMS, judgeItem, judgeSiAlFeGroup, recommendedAction, summarize, type SpecItem } from "../qualitySpec";

interface Config {
  kind: "import" | "export";
  title: string;
  subtitle: string;
  endpoint: string;       // /trade/imports | /trade/exports
  entityType: string;     // import | export
  partnerKey: "supplier" | "buyer";
  partnerLabel: string;
  lcLabel?: string;       // "LC개설" 라벨을 다르게 쓸 경우 (예: 수입현황 "구매자(Buyer)")
}

const INCOTERMS = ["FOB", "CFR", "CIF"];
const PAYMENT_TYPES = ["LC", "TT"];

// 진행상황 공용 파이프라인 (수입/수출 동일)
const STAGES = [
  { v: "contracted", l: "계약" },
  { v: "shipped", l: "선적" },
  { v: "customs", l: "통관" },
  { v: "stored", l: "입고" },
  { v: "processed", l: "가공" },
  { v: "released", l: "출고" },
  { v: "settled", l: "정산" },
];
// 예전 상태값(도착/통관입고/멜팅/완료 등)도 파이프라인 어딘가에 매칭되도록
const LEGACY_STAGE: Record<string, number> = { arrived: 1, cleared: 3, melt_in: 4, melt_out: 4, delivered: 6, done: 6 };
function stageIdx(status: string) {
  const i = STAGES.findIndex((s) => s.v === status);
  return i >= 0 ? i : (LEGACY_STAGE[status] ?? 0);
}

// 목록에 보이는 상태: 날짜와 세부 단계로 자동 판단 (선적전 → 이동중 → 도착 → 통관중 → 입고완료)
export const DISP = [
  { k: "before", l: "선적전", cls: "bg-slate-100 text-slate-600 ring-slate-200" },
  { k: "moving", l: "이동중", cls: "bg-blue-50 text-blue-700 ring-blue-200" },
  { k: "arrived", l: "도착", cls: "bg-amber-50 text-amber-700 ring-amber-200" },
  { k: "customs", l: "통관중", cls: "bg-violet-50 text-violet-700 ring-violet-200" },
  { k: "done", l: "입고완료", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
] as const;
function todayStr() { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; }
export function dispStatus(r: any): string {
  if (["stored", "processed", "released", "settled", "delivered", "done", "cleared", "melt_in", "melt_out"].includes(r.status)) return "done";
  if (r.status === "customs") return "customs";
  const t = todayStr();
  if (r.eta && r.eta <= t) return "arrived";
  if ((r.etd && r.etd <= t) || r.status === "shipped" || r.status === "arrived") return r.status === "arrived" ? "arrived" : "moving";
  return "before";
}
export function StatusChip({ r }: { r: any }) {
  const d = DISP.find((x) => x.k === dispStatus(r))!;
  return <span className={`inline-flex items-center rounded px-2 py-0.5 text-[12px] font-semibold ring-1 ring-inset ${d.cls}`}>{d.l}</span>;
}
const PAGE_SIZE = 10;

function uniqueOptions(items: any[], key: string, numeric = false) {
  const m = new Map<string, number>();
  for (const r of items) {
    const k = (r[key] || "").toString().trim();
    if (k) m.set(k, (m.get(k) || 0) + 1);
  }
  return Array.from(m.entries()).sort((a, b) => numeric ? Number(a[0]) - Number(b[0]) : a[0].localeCompare(b[0], "ko"));
}

// 테이블 셀 바로 수정용 인라인 입력 (바깥 클릭으로 인한 행 펼치기 토글 방지 포함)
function EditableCell({ value, onCommit, type = "text", placeholder, className = "", width, padX, list }:
  { value: any; onCommit: (v: string) => void; type?: string; placeholder?: string; className?: string; width?: number; padX?: number; list?: string }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => { setV(value ?? ""); }, [value]);
  // width/padX는 인라인 style로 지정한다 — Tailwind의 w-full(기본값)·px-1.5(기본값)와
  // w-10/w-14, px-0.5 같은 오버라이드 클래스가 같은 className 문자열에 함께 있으면,
  // 컴파일된 CSS에서 어느 쪽이 나중에 선언됐는지에 따라 승자가 갈려 의도한 값이 무시되는 문제가 있어
  // (실제로 단가 입력칸 폭, 날짜 입력칸 패딩이 이 때문에 깨졌었음),
  // 폭/패딩 오버라이드가 필요한 곳은 className이 아니라 style로 줘서 그 문제를 원천적으로 피한다.
  return (
    <input
      type={type}
      list={list}
      placeholder={placeholder}
      className={`${width ? "" : "w-full"} min-w-0 truncate rounded border border-transparent bg-transparent ${padX == null ? "px-1.5" : ""} py-1 text-sm text-slate-700 hover:border-slate-200 focus:border-brand-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-400 ${className}`}
      style={{ ...(width ? { width, flexShrink: 0 } : {}), ...(padX != null ? { paddingLeft: padX, paddingRight: padX } : {}) }}
      value={v}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => { if (String(v) !== String(value ?? "")) onCommit(v); }}
    />
  );
}

// 날짜칸이 너무 넓어지는 걸 막기 위해, 평소에는 "MM-DD"만 짧게 보여주고
// 클릭하면 그 자리에서 실제 날짜 입력칸(연도 포함)으로 바뀌어 고치고, 포커스를 벗어나면 다시 짧은 표시로 돌아간다.
const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"];
function weekdayKo(v: string): string {
  const [y, m, d] = v.split("-").map(Number);
  if (!y || !m || !d) return "";
  return WEEKDAY_KO[new Date(y, m - 1, d).getDay()] || "";
}

function CompactDateCell({ value, onCommit, showWeekday }: { value: string | null | undefined; onCommit: (v: string) => void; showWeekday?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value ?? "");
  useEffect(() => { setV(value ?? ""); }, [value]);
  if (editing) {
    return (
      <input
        type="date"
        autoFocus
        className="w-full min-w-0 truncate rounded border border-brand-400 bg-white px-1 py-1 text-xs text-slate-700 focus:outline-none"
        value={v}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => { setEditing(false); if (v !== (value ?? "")) onCommit(v); }}
      />
    );
  }
  return (
    <button
      type="button"
      className="w-full truncate rounded border border-transparent px-1 py-1 text-center text-xs text-slate-700 hover:border-slate-200 hover:bg-slate-50"
      onClick={(e) => { e.stopPropagation(); setEditing(true); }}
    >
      {value ? `${value.slice(5)}${showWeekday ? `(${weekdayKo(value)})` : ""}` : <span className="text-slate-300">--</span>}
    </button>
  );
}

// 열 제목 자리에 바로 필터 드롭다운을 넣어서, 위에 따로 필터줄을 두지 않고 한 줄로 합친다
function FilterHeader({ label, value, options, onChange }:
  { label: string; value: string; options: [string, number][]; onChange: (v: string) => void }) {
  const active = !!value;
  return (
    <th className={`th truncate p-0 ${active ? "bg-brand-50" : ""}`}>
      <select
        className={`w-full cursor-pointer truncate border-0 bg-transparent px-1.5 py-2.5 text-left mono-label focus:outline-none focus:ring-1 focus:ring-inset focus:ring-brand-400 ${active ? "text-brand-700" : "text-on-surface-variant"}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{label}</option>
        {options.map(([name, count]) => <option key={name} value={name}>{name} ({count})</option>)}
      </select>
    </th>
  );
}

function StagePipeline({ status, onSelect }: { status: string; onSelect: (v: string) => void }) {
  const cur = stageIdx(status);
  return (
    <div className="flex flex-wrap items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      {STAGES.map((s, i) => (
        <div key={s.v} className="flex items-center">
          <button
            type="button"
            title={s.l}
            onClick={() => onSelect(s.v)}
            className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-bold transition ${
              i < cur ? "bg-brand-100 text-brand-700 hover:bg-brand-200"
              : i === cur ? "bg-brand-600 text-white"
              : "bg-slate-100 text-slate-400 hover:bg-slate-200"
            }`}
          >
            {s.l}
          </button>
          {i < STAGES.length - 1 && <div className={`h-0.5 w-3 ${i < cur ? "bg-brand-300" : "bg-slate-200"}`} />}
        </div>
      ))}
    </div>
  );
}

export function AttachmentPanel({ entityType, entityId, category, label }:
  { entityType: string; entityId: number; category: string; label: string }) {
  const [files, setFiles] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  // 패널 전체에 드래그 중일 때는 자식 요소(li 등)를 넘나들 때마다 dragenter/dragleave가 반복 발생해서
  // 카운터로 중첩 횟수를 세어, 0으로 돌아왔을 때만 드래그오버 표시를 꺼준다.
  const dragCounter = useRef(0);

  function load() {
    api.get(`/files/list?entity_type=${entityType}&entity_id=${entityId}&category=${category}`)
      .then((r) => setFiles(r.items || []));
  }
  useEffect(load, [entityType, entityId, category]);

  async function uploadFiles(list: FileList | File[]) {
    const arr = Array.from(list);
    if (arr.length === 0) return;
    setBusy(true);
    try {
      for (const file of arr) await api.upload(file, entityType, entityId, category);
      load();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    await uploadFiles(list);
    e.target.value = "";
  }
  function onDragEnter(e: React.DragEvent) {
    e.preventDefault();
    if (e.dataTransfer.types.includes("Files")) {
      dragCounter.current++;
      setDragOver(true);
    }
  }
  function onDragOver(e: React.DragEvent) {
    e.preventDefault();
  }
  function onDragLeave(e: React.DragEvent) {
    e.preventDefault();
    dragCounter.current = Math.max(0, dragCounter.current - 1);
    if (dragCounter.current === 0) setDragOver(false);
  }
  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    dragCounter.current = 0;
    setDragOver(false);
    if (e.dataTransfer.files?.length) await uploadFiles(e.dataTransfer.files);
  }
  async function updateDesc(id: number, d: string) {
    try { await api.put(`/files/${id}`, { description: d }); load(); } catch (err: any) { alert(err.message); }
  }
  async function remove(id: number) {
    if (!confirm("삭제하시겠습니까? (파일함에 백업된 사본은 유지됩니다)")) return;
    await api.del(`/files/${id}`);
    load();
  }

  return (
    <div
      className={`rounded-lg border p-3 transition-colors ${dragOver ? "border-brand-400 bg-brand-50" : "border-slate-200 bg-white"}`}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-600">{label}</div>
        <label className="btn-secondary cursor-pointer whitespace-nowrap px-2 py-1 text-xs">
          {busy ? "업로드중..." : "+ 파일 추가"}
          <input type="file" multiple className="hidden" onChange={onUpload} disabled={busy} />
        </label>
      </div>
      {dragOver ? (
        <p className="pointer-events-none rounded border-2 border-dashed border-brand-400 py-3 text-center text-xs font-semibold text-brand-600">
          여기에 파일을 놓으면 업로드됩니다
        </p>
      ) : files.length === 0 ? (
        <p className="text-xs text-slate-400">첨부된 파일이 없습니다</p>
      ) : (
        <ul className="space-y-1">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 rounded bg-slate-50 px-2 py-1.5 text-xs">
              <div className="flex w-1/2 min-w-0 items-center gap-1">
                <button className="min-w-0 flex-1 truncate text-left text-brand-600 hover:underline" onClick={() => api.preview(f.id)} title={`${f.file_name} (클릭하면 미리보기)`}>
                  {f.file_name}
                </button>
                <button className="shrink-0 text-slate-400 hover:text-brand-600" onClick={() => api.download(f.id, f.file_name)} title="다운로드">
                  ⬇
                </button>
              </div>
              <input
                className="w-1/2 min-w-0 rounded border border-transparent bg-transparent px-1 py-0.5 text-slate-500 hover:border-slate-200 focus:border-brand-400 focus:bg-white focus:outline-none"
                defaultValue={f.description || ""}
                placeholder="이 파일에 대한 설명 추가"
                onClick={(e) => e.stopPropagation()}
                onBlur={(e) => { if (e.target.value !== (f.description || "")) updateDesc(f.id, e.target.value); }}
              />
              <button className="shrink-0 text-slate-400 hover:text-red-500" onClick={() => remove(f.id)}>삭제</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NoteBox({ value, onCommit }: { value: string | null | undefined; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => { setV(value ?? ""); }, [value]);
  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3" onClick={(e) => e.stopPropagation()}>
      <div className="mb-1 text-xs font-semibold text-slate-600">📝 메모</div>
      <textarea
        className="input text-xs"
        rows={2}
        placeholder="이 건에 대한 메모를 남겨주세요"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => { if (v !== (value ?? "")) onCommit(v); }}
      />
    </div>
  );
}

// 행을 펼쳤을 때 보이는 한 줄짜리 입력 필드 (예: BL번호)
function InlineField({ icon, label, value, placeholder, onCommit }:
  { icon: string; label: string; value: string | null | undefined; placeholder?: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => { setV(value ?? ""); }, [value]);
  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3" onClick={(e) => e.stopPropagation()}>
      <div className="mb-1 text-xs font-semibold text-slate-600">{icon} {label}</div>
      <input
        className="input text-xs"
        placeholder={placeholder}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => { if (v !== (value ?? "")) onCommit(v); }}
      />
    </div>
  );
}

// 🧪 품질규격 비교 — 측정값을 입력하면 [기력용 바이오중유 품질규격] 기준과 즉시 비교해서 보여주고,
// 저장하면 이력으로 쌓인다(과거 기록 불러오기/삭제 가능).
// 📷 COA(분석성적서) 이미지 — 품질규격 비교에서 바로 업로드하고, 썸네일을 클릭하면 새 탭에서 원본 크기로 미리볼 수 있다.
function CoaPanel({ entityType, entityId }: { entityType: string; entityId: number }) {
  const [files, setFiles] = useState<any[]>([]);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const dragCounter = useRef(0);

  function load() {
    api.get(`/files/list?entity_type=${entityType}&entity_id=${entityId}&category=coa`).then((r) => setFiles(r.items || []));
  }
  useEffect(load, [entityType, entityId]);

  // 이미지 파일은 미리 내려받아 썸네일로 보여준다 (다운로드는 토큰 인증이 필요해서 img src에 바로 못 씀)
  useEffect(() => {
    const createdUrls: string[] = [];
    let cancelled = false;
    (async () => {
      for (const f of files) {
        if (!f.content_type?.startsWith("image/") || thumbs[f.id]) continue;
        try {
          const token = getToken();
          const res = await fetch(`/api/files/download/${f.id}?inline=1`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
          if (!res.ok || cancelled) continue;
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          createdUrls.push(url);
          if (!cancelled) setThumbs((p) => ({ ...p, [f.id]: url }));
        } catch {
          // 썸네일 실패는 무시 — 파일명으로라도 보여주고 미리보기 버튼은 그대로 동작
        }
      }
    })();
    return () => { cancelled = true; createdUrls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [files]);

  async function uploadFiles(list: FileList | File[]) {
    const arr = Array.from(list);
    if (arr.length === 0) return;
    setBusy(true);
    try {
      for (const file of arr) await api.upload(file, entityType, entityId, "coa");
      load();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function onFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const list = e.target.files;
    if (list && list.length) await uploadFiles(list);
    e.target.value = "";
  }
  function onDragEnter(e: React.DragEvent) {
    e.preventDefault();
    if (e.dataTransfer.types.includes("Files")) { dragCounter.current++; setDragOver(true); }
  }
  function onDragOver(e: React.DragEvent) { e.preventDefault(); }
  function onDragLeave(e: React.DragEvent) {
    e.preventDefault();
    dragCounter.current = Math.max(0, dragCounter.current - 1);
    if (dragCounter.current === 0) setDragOver(false);
  }
  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    dragCounter.current = 0;
    setDragOver(false);
    if (e.dataTransfer.files?.length) await uploadFiles(e.dataTransfer.files);
  }
  async function remove(id: number) {
    if (!confirm("이 COA 이미지를 삭제하시겠습니까?")) return;
    await api.del(`/files/${id}`);
    load();
  }

  return (
    <div
      className={`mb-3 rounded-lg border p-3 transition-colors ${dragOver ? "border-brand-400 bg-brand-50" : "border-slate-200 bg-white"}`}
      onClick={(e) => e.stopPropagation()} onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-600">📷 COA 분석표 이미지</div>
        <label className="btn-secondary cursor-pointer whitespace-nowrap px-2 py-1 text-xs">
          {busy ? "업로드중..." : "+ 이미지 추가"}
          <input type="file" accept="image/*,.pdf" multiple className="hidden" onChange={onFileInput} disabled={busy} />
        </label>
      </div>
      {dragOver ? (
        <p className="pointer-events-none rounded border-2 border-dashed border-brand-400 py-4 text-center text-xs font-semibold text-brand-600">
          여기에 이미지를 놓으면 업로드됩니다
        </p>
      ) : files.length === 0 ? (
        <p className="text-xs text-slate-400">업로드된 COA 이미지가 없습니다. 분석일지·성적서 사진을 끌어다 놓거나 "+ 이미지 추가"로 올려보세요.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {files.map((f) => (
            <div key={f.id} className="group relative h-20 w-20 shrink-0 overflow-hidden rounded border border-slate-200 bg-slate-50">
              <button
                type="button"
                className="block h-full w-full"
                title={`${f.file_name} (클릭하면 크게 보기)`}
                onClick={() => api.preview(f.id)}
              >
                {thumbs[f.id] ? (
                  <img src={thumbs[f.id]} alt={f.file_name} className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full w-full items-center justify-center p-1 text-center text-[10px] text-slate-400">{f.file_name}</span>
                )}
              </button>
              <button
                type="button"
                className="absolute right-0.5 top-0.5 hidden h-5 w-5 items-center justify-center rounded-full bg-black/60 text-xs text-white hover:bg-red-600 group-hover:flex"
                title="삭제"
                onClick={() => remove(f.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function QualityPanel({ entityType, entityId, draft, onDraftChange }:
  { entityType: string; entityId: number; draft?: Record<string, string>; onDraftChange?: (m: Record<string, string>) => void }) {
  const [history, setHistory] = useState<any[]>([]);
  // 같은 행의 원가계산 패널이 함께 열려 있을 때 끊김 없이 이어 쓸 수 있도록, 입력 중인 값은 draft로도 받아서 시작한다
  const [measured, setMeasured] = useState<Record<string, string>>(draft || {});
  const [saving, setSaving] = useState(false);
  const [loadedOnce, setLoadedOnce] = useState(!!draft);

  function load() {
    api.get(`/calc/quality?entity_type=${entityType}&entity_id=${entityId}`).then((r) => {
      const items = r.items || [];
      setHistory(items);
      if (!loadedOnce && items[0]) {
        const m = Object.fromEntries(Object.entries(items[0].measured).map(([k, v]) => [k, String(v)]));
        setMeasured(m);
        onDraftChange?.(m);
      }
      setLoadedOnce(true);
    });
  }
  useEffect(load, [entityType, entityId]);

  function setVal(key: string, v: string) {
    setMeasured((p) => {
      const next = { ...p, [key]: v };
      onDraftChange?.(next);
      return next;
    });
  }
  function loadFrom(h: any) {
    const m = Object.fromEntries(Object.entries(h.measured).map(([k, v]) => [k, String(v)]));
    setMeasured(m);
    onDraftChange?.(m);
  }

  const summary = summarize(measured);

  async function save() {
    setSaving(true);
    try {
      const clean: Record<string, string | number> = {};
      for (const spec of SPEC_ITEMS) {
        const v = measured[spec.key];
        if (v === undefined || v === "" || v === null) continue;
        clean[spec.key] = spec.criterion === "등급" ? v : Number(v);
      }
      await api.post("/calc/quality", { entity_type: entityType, entity_id: entityId, measured: clean });
      load();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  }
  async function removeHist(id: number) {
    if (!confirm("이 측정 기록을 삭제하시겠습니까?")) return;
    await api.del(`/calc/quality/${id}`);
    load();
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3" onClick={(e) => e.stopPropagation()}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-600">🧪 품질규격 비교</div>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${summary.total === 0 ? "bg-slate-100 text-slate-400" : summary.bad > 0 ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"}`}>
            {summary.total === 0 ? "측정값을 입력하세요" : summary.bad > 0 ? `부적합 ${summary.bad}개` : "전체 적합"}
          </span>
          <button className="btn-secondary whitespace-nowrap px-2 py-1 text-xs" onClick={save} disabled={saving}>{saving ? "저장중..." : "저장"}</button>
        </div>
      </div>
      <CoaPanel entityType={entityType} entityId={entityId} />
      {(() => {
        // 1열을 끝까지 다 채운 다음 2열로 넘어가도록(가로로 번갈아 섞이지 않게) 배열을 반으로 나눠서 각자 렌더링한다
        const mid = Math.ceil(SPEC_ITEMS.length / 2);
        const columns = [SPEC_ITEMS.slice(0, mid), SPEC_ITEMS.slice(mid)];
        // 원가계산(예상판가)에서 그대로 쓰이는 AV/IV/S(황)는 눈에 띄게 강조 표시
        const PRICE_LINKED_KEYS = new Set(["av", "iv", "s"]);
        const renderRow = (spec: SpecItem) => {
          const isSiAlFe = spec.group === "si_al_fe";
          const verdict = isSiAlFe ? (spec.key === "si" ? judgeSiAlFeGroup(measured) : "") : judgeItem(spec, measured[spec.key]);
          const action = isSiAlFe && spec.key !== "si" ? "" : recommendedAction(spec, verdict as any);
          const highlighted = PRICE_LINKED_KEYS.has(spec.key);
          return (
            <div key={spec.key} className={`flex items-center gap-1.5 rounded border-b py-1 text-[11px] ${highlighted ? "border-amber-100 bg-amber-50/70 px-1.5" : "border-slate-50"}`}>
              <span className={`w-[130px] shrink-0 whitespace-nowrap font-semibold ${highlighted ? "text-amber-800" : "text-slate-700"}`} title={spec.item}>
                {highlighted && "⭐ "}{spec.abbr}
              </span>
              <span className={`w-[170px] shrink-0 whitespace-nowrap ${highlighted ? "text-amber-600" : "text-slate-400"}`} title={spec.specLabel}>{spec.specLabel}</span>
              <input
                className={`w-12 shrink-0 rounded border bg-white px-1 py-0.5 text-[11px] focus:outline-none ${highlighted ? "border-amber-300 focus:border-amber-500" : "border-slate-200 focus:border-brand-400"}`}
                value={measured[spec.key] ?? ""}
                placeholder={spec.criterion === "등급" ? "1b" : ""}
                onChange={(e) => setVal(spec.key, e.target.value)}
              />
              <span className={`w-8 shrink-0 text-right font-semibold ${verdict === "부적합" ? "text-red-600" : verdict === "적합" ? "text-green-600" : "text-slate-300"}`} title={action || undefined}>
                {verdict || "-"}
              </span>
            </div>
          );
        };
        return (
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {columns.map((col, i) => <div key={i}>{col.map(renderRow)}</div>)}
          </div>
        );
      })()}
      {history.length > 0 && (
        <div className="mt-3 border-t border-slate-100 pt-2">
          <div className="mb-1 text-[11px] font-semibold text-slate-400">측정 기록</div>
          <ul className="space-y-1">
            {history.map((h) => {
              const hs = summarize(h.measured);
              return (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-1 rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-500">
                  <span>{new Date(h.created_at).toLocaleString("ko-KR")} · {h.created_by_name || "-"} · {hs.total === 0 ? "측정값 없음" : hs.bad > 0 ? `부적합 ${hs.bad}개` : "전체 적합"}</span>
                  <span className="flex items-center gap-2">
                    <button className="text-brand-600 hover:underline" onClick={() => loadFrom(h)}>불러오기</button>
                    <button className="text-slate-400 hover:text-red-500" onClick={() => removeHist(h.id)}>삭제</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

const LC_TYPES = ["매입처(타사) LC 개설", "오르카(당사) LC 개설 - Usance"];
const PROC_TYPES = ["탈수", "탈검", "블랜딩", "없음"];

// [예상판가 빠른계산] 탭의 계산식을 그대로 옮긴 것 — 기준정보(환율·마진율·물류비·가공비/로스율)에 폼 입력값을 적용한다.
function computePrice(settings: any, f: any) {
  if (!settings) return null;
  const marginRate = settings.lcMargin[f.lc_type] ?? 0;
  const proc = settings.processing[f.proc_type] ?? { cost: 0, loss: 0 };
  const rate = Number(f.exchange_rate) || settings.exchangeRate;
  const contractPrice = Number(f.contract_price) || 0;
  const freight = Number(f.freight) || 0;
  const buyingPrice = f.incoterms === "FOB" ? contractPrice + freight : contractPrice;
  const orcaPrice = buyingPrice * (1 + marginRate);
  const muldePrice = Math.ceil((rate * orcaPrice) / 1000);
  // 항만비·컨테이너운송료·멜팅비·1차/2차운송은 기준정보 기본값을 건별로 덮어쓸 수 있다 (비어있으면 기본값 사용)
  const customs = f.customs !== "" && f.customs != null ? Number(f.customs) : settings.logistics.customs;
  const cntr = f.cntr !== "" && f.cntr != null ? Number(f.cntr) : settings.logistics.cntr;
  const melting = f.melting !== "" && f.melting != null ? Number(f.melting) : settings.logistics.melting;
  const transport1 = f.transport1 !== "" && f.transport1 != null ? Number(f.transport1) : settings.logistics.transport1;
  const transport2 = f.transport2 !== "" && f.transport2 != null ? Number(f.transport2) : settings.logistics.transport2;
  const lossCost = muldePrice * proc.loss;
  const totalCost = muldePrice + customs + cntr + melting + transport1 + proc.cost + lossCost + transport2;
  // 마진율은 기준정보 기본값을 쓰되, 예상판가를 가늠해보고 싶을 때 건별로 조절할 수 있다 (%)
  const marginRatePct = f.margin_rate !== "" && f.margin_rate != null ? Number(f.margin_rate) / 100 : settings.salesMarginRate;
  const margin = Math.ceil(totalCost * marginRatePct);
  const expectedPrice = totalCost + margin;
  const qty = f.quantity !== "" && f.quantity != null ? Number(f.quantity) : null;
  const totalBuyAmount = qty != null ? qty * buyingPrice : null;
  const totalSellAmount = qty != null ? qty * 1000 * expectedPrice : null;
  return {
    buyingPrice, orcaPrice, muldePrice, totalCost, margin, marginRatePct, expectedPrice, totalBuyAmount, totalSellAmount,
    // 총원가가 나오기까지의 비용 구성 (항만비~2차운송)
    breakdown: { customs, cntr, melting, transport1, procCost: proc.cost, lossRate: proc.loss, lossCost, transport2 },
  };
}

// ₩ 표시용 — 정수면 그대로, 소수면 소수점 첫째자리까지
function fmtWon(n: number) {
  return Math.abs(n - Math.round(n)) < 0.01 ? Math.round(n).toLocaleString() : n.toFixed(1);
}

// 💰 예상판가 빠른계산 — 쉬퍼 오퍼가를 입력하면 기준정보를 적용해 즉시 예상판가를 계산해서 보여주고,
// 저장하면 이력으로 쌓인다. 품질규격 비교에서 저장된 AV/IV/S(황) 최신값을 자동으로 불러와 참고로 보여준다.
export function PriceCalcPanel({ entityType, entityId, defaultProduct, defaultQuantity, defaultShipper, defaultIncoterms, defaultContractPrice, qualityDraft }:
  { entityType: string; entityId: number; defaultProduct?: string; defaultQuantity?: number | null; defaultShipper?: string; defaultIncoterms?: string; defaultContractPrice?: number | null; qualityDraft?: Record<string, string> }) {
  const [settings, setSettings] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState<any>({
    shipper: defaultShipper || "", product: defaultProduct || "", quantity: defaultQuantity ?? "", incoterms: defaultIncoterms || "FOB",
    contract_price: defaultContractPrice ?? "", freight: "", lc_type: LC_TYPES[0], proc_type: PROC_TYPES[0], exchange_rate: "",
    customs: "", cntr: "", melting: "", transport1: "", transport2: "", margin_rate: "",
    av: qualityDraft?.av ?? "", iv: qualityDraft?.iv ?? "", s_value: qualityDraft?.s ?? "",
  });
  // 수출자(Shipper)·품목명·수량·Incoterms·계약금액은 이 건의 행 데이터와 항상 같은 값을 쓰도록 자동 연동 (여기선 따로 입력 안 함)
  useEffect(() => {
    setF((p: any) => ({
      ...p,
      shipper: defaultShipper || "", product: defaultProduct || "", quantity: defaultQuantity ?? "",
      incoterms: defaultIncoterms || "FOB", contract_price: defaultContractPrice ?? "",
    }));
  }, [defaultShipper, defaultProduct, defaultQuantity, defaultIncoterms, defaultContractPrice]);
  // AV/IV/S는 품질규격 비교에서 입력하는 즉시(저장 전이라도) 같은 행이면 바로 따라온다
  useEffect(() => {
    if (!qualityDraft) return;
    setF((p: any) => ({ ...p, av: qualityDraft.av ?? "", iv: qualityDraft.iv ?? "", s_value: qualityDraft.s ?? "" }));
  }, [qualityDraft]);

  function load() {
    api.get("/calc/settings").then((r) => {
      setSettings(r.item);
      setF((p: any) => ({
        ...p,
        exchange_rate: p.exchange_rate || r.item.exchangeRate,
        customs: p.customs !== "" ? p.customs : r.item.logistics.customs,
        cntr: p.cntr !== "" ? p.cntr : r.item.logistics.cntr,
        melting: p.melting !== "" ? p.melting : r.item.logistics.melting,
        transport1: p.transport1 !== "" ? p.transport1 : r.item.logistics.transport1,
        transport2: p.transport2 !== "" ? p.transport2 : r.item.logistics.transport2,
        margin_rate: p.margin_rate !== "" ? p.margin_rate : Number((r.item.salesMarginRate * 100).toFixed(2)),
      }));
    });
    api.get(`/calc/price?entity_type=${entityType}&entity_id=${entityId}`).then((r) => setHistory(r.items || []));
    // 품질규격 쪽에서 이미 입력(draft) 중인 값이 있으면 그걸 우선하고, 없을 때만 저장된 기록에서 가져온다
    if (!qualityDraft) {
      api.get(`/calc/quality?entity_type=${entityType}&entity_id=${entityId}`).then((r) => {
        const latest = r.items?.[0];
        if (latest) {
          setF((p: any) => ({
            ...p,
            av: p.av || latest.measured.av || "",
            iv: p.iv || latest.measured.iv || "",
            s_value: p.s_value || latest.measured.s || "",
          }));
        }
      });
    }
  }
  useEffect(load, [entityType, entityId]);

  function set(k: string, v: any) { setF((p: any) => ({ ...p, [k]: v })); }
  function loadFrom(h: any) {
    // 수출자·품목명·수량·Incoterms·계약금액은 항상 현재 행 값을 따르므로 과거 기록 값으로 덮어쓰지 않는다
    setF((p: any) => ({
      ...p,
      freight: h.freight ?? "", lc_type: h.lc_type || LC_TYPES[0], proc_type: h.proc_type || PROC_TYPES[0],
      exchange_rate: h.exchange_rate ?? "", av: h.av ?? "", iv: h.iv ?? "", s_value: h.s_value ?? "",
      customs: h.customs ?? p.customs, cntr: h.cntr ?? p.cntr, melting: h.melting ?? p.melting,
      transport1: h.transport1 ?? p.transport1, transport2: h.transport2 ?? p.transport2,
      margin_rate: h.margin_rate != null ? Number((h.margin_rate * 100).toFixed(2)) : p.margin_rate,
    }));
  }

  const preview = computePrice(settings, f);

  async function save() {
    setSaving(true);
    try {
      await api.post("/calc/price", { entity_type: entityType, entity_id: entityId, ...f });
      load();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  }
  async function removeHist(id: number) {
    if (!confirm("이 계산 기록을 삭제하시겠습니까?")) return;
    await api.del(`/calc/price/${id}`);
    load();
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3" onClick={(e) => e.stopPropagation()}>
      <div className="mb-2 flex items-center justify-between">
        <div className="text-xs font-semibold text-slate-600">💰 원가계산 (예상판가 빠른계산)</div>
        <button className="btn-secondary whitespace-nowrap px-2 py-1 text-xs" onClick={save} disabled={saving}>{saving ? "저장중..." : "계산 저장"}</button>
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded bg-slate-50 px-2 py-1.5 text-[11px] text-slate-500">
        <span>수출자(Shipper) <span className="font-semibold text-slate-700">{f.shipper || "-"}</span></span>
        <span>품목 <span className="font-semibold text-slate-700">{f.product || "-"}{f.quantity !== "" ? ` · ${Number(f.quantity).toLocaleString()}MT` : ""}</span></span>
        <span className="text-slate-400">— 위 원료명 · 공급사 · 물량 열과 자동 연동됩니다 (바꾸려면 행에서 직접 수정)</span>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="w-20 shrink-0 text-[11px] text-slate-500">Incoterms
          <div className="input mt-0.5 cursor-default bg-slate-50 text-xs text-slate-600">{f.incoterms || "-"}</div>
        </label>
        <label className="w-24 shrink-0 text-[11px] text-slate-500">계약금액 ($/MT)
          <div className="input mt-0.5 cursor-default bg-slate-50 text-xs text-slate-600">{f.contract_price !== "" ? Number(f.contract_price).toLocaleString() : "-"}</div>
        </label>
        <label className="w-24 shrink-0 text-[11px] text-slate-500">해상운임 ($/MT)
          <input type="number" className="input mt-0.5 text-xs" value={f.freight} onChange={(e) => set("freight", e.target.value)} />
        </label>
        <label className="w-40 shrink-0 text-[11px] text-slate-500">LC 개설처
          <select className="input mt-0.5 text-xs" value={f.lc_type} onChange={(e) => set("lc_type", e.target.value)}>
            {LC_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label className="w-20 shrink-0 text-[11px] text-slate-500">가공 Type
          <select className="input mt-0.5 text-xs" value={f.proc_type} onChange={(e) => set("proc_type", e.target.value)}>
            {PROC_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label className="w-20 shrink-0 text-[11px] text-slate-500">환율 (₩/$)
          <input type="number" className="input mt-0.5 text-xs" value={f.exchange_rate} onChange={(e) => set("exchange_rate", e.target.value)} />
        </label>
        <div className="shrink-0 text-[11px] text-slate-500">
          AV / IV / S <span className="text-slate-300">(품질규격 연동)</span>
          <div className="mt-0.5 flex items-center gap-1">
            <input type="number" title="AV" placeholder="AV" className="input w-14 px-1 text-xs" value={f.av} onChange={(e) => set("av", e.target.value)} />
            <input type="number" title="IV" placeholder="IV" className="input w-14 px-1 text-xs" value={f.iv} onChange={(e) => set("iv", e.target.value)} />
            <input type="number" title="S" placeholder="S" className="input w-14 px-1 text-xs" value={f.s_value} onChange={(e) => set("s_value", e.target.value)} />
          </div>
        </div>
      </div>

      {preview && (
        <div className="mt-3 rounded bg-slate-50 p-2 text-xs">
          <div className="flex flex-wrap items-start gap-x-4 gap-y-1.5">
            <div><span className="text-slate-400">Buying Price</span><div className="font-bold">${preview.buyingPrice.toLocaleString()}/MT</div></div>
            <div><span className="text-slate-400">Orca Price</span><div className="font-bold">${preview.orcaPrice.toFixed(2)}/MT</div></div>
            <div><span className="text-slate-400">물대</span><div className="font-bold">₩{preview.muldePrice.toLocaleString()}/kg</div></div>
            <div><span className="text-slate-400">총원가</span><div className="text-base font-extrabold text-brand-700">₩{preview.totalCost.toLocaleString()}/kg</div></div>
            <div>
              <span className="text-slate-400">마진 (<input type="number" step="0.1" className="w-10 border-b border-dashed border-slate-300 bg-transparent px-0.5 text-center focus:border-brand-400 focus:outline-none" value={f.margin_rate} onChange={(e) => set("margin_rate", e.target.value)} />%)</span>
              <div className="font-bold">₩{preview.margin.toLocaleString()}/kg</div>
            </div>
            <div><span className="text-slate-400">예상판가</span><div className="font-bold">₩{preview.expectedPrice.toLocaleString()}/kg</div></div>
          </div>
          {preview.totalSellAmount != null && (
            <div className="mt-1.5 text-slate-500">총구매금액 ${preview.totalBuyAmount?.toLocaleString()} · 총예상판매금액 ₩{preview.totalSellAmount?.toLocaleString()}</div>
          )}
        </div>
      )}

      {preview && (
        <div className="mt-2 rounded border border-slate-100 p-2">
          <div className="mb-1 text-[11px] font-semibold text-slate-400">원가 구성 (물대 → 총원가) — 항만비~2차운송은 직접 수정 가능</div>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-600">
            <span className="rounded bg-slate-50 px-1.5 py-0.5">물대 ₩{preview.muldePrice.toLocaleString()}</span>
            <span className="text-slate-300">+</span>
            <label className="flex items-center gap-1 rounded bg-slate-50 px-1.5 py-0.5">
              항만비 ₩<input type="number" className="w-12 border-b border-dashed border-slate-300 bg-transparent px-0.5 text-right focus:border-brand-400 focus:outline-none" value={f.customs} onChange={(e) => set("customs", e.target.value)} />
            </label>
            <span className="text-slate-300">+</span>
            <label className="flex items-center gap-1 rounded bg-slate-50 px-1.5 py-0.5">
              컨테이너운송료 ₩<input type="number" className="w-12 border-b border-dashed border-slate-300 bg-transparent px-0.5 text-right focus:border-brand-400 focus:outline-none" value={f.cntr} onChange={(e) => set("cntr", e.target.value)} />
            </label>
            <span className="text-slate-300">+</span>
            <label className="flex items-center gap-1 rounded bg-slate-50 px-1.5 py-0.5">
              멜팅비 ₩<input type="number" className="w-12 border-b border-dashed border-slate-300 bg-transparent px-0.5 text-right focus:border-brand-400 focus:outline-none" value={f.melting} onChange={(e) => set("melting", e.target.value)} />
            </label>
            <span className="text-slate-300">+</span>
            <label className="flex items-center gap-1 rounded bg-slate-50 px-1.5 py-0.5">
              1차운송 ₩<input type="number" className="w-12 border-b border-dashed border-slate-300 bg-transparent px-0.5 text-right focus:border-brand-400 focus:outline-none" value={f.transport1} onChange={(e) => set("transport1", e.target.value)} />
            </label>
            <span className="text-slate-300">+</span>
            <span className="rounded bg-slate-50 px-1.5 py-0.5">가공비({f.proc_type}) ₩{fmtWon(preview.breakdown.procCost)}</span>
            <span className="text-slate-300">+</span>
            <span className="rounded bg-slate-50 px-1.5 py-0.5">로스비용 ₩{fmtWon(preview.breakdown.lossCost)} <span className="text-slate-400">(로스율 {(preview.breakdown.lossRate * 100).toFixed(1)}%)</span></span>
            <span className="text-slate-300">+</span>
            <label className="flex items-center gap-1 rounded bg-slate-50 px-1.5 py-0.5">
              2차운송 ₩<input type="number" className="w-12 border-b border-dashed border-slate-300 bg-transparent px-0.5 text-right focus:border-brand-400 focus:outline-none" value={f.transport2} onChange={(e) => set("transport2", e.target.value)} />
            </label>
            <span className="text-slate-300">=</span>
            <span className="rounded bg-brand-50 px-1.5 py-0.5 font-bold text-brand-700">총원가 ₩{preview.totalCost.toLocaleString()}/kg</span>
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className="mt-3 border-t border-slate-100 pt-2">
          <div className="mb-1 text-[11px] font-semibold text-slate-400">계산 기록</div>
          <ul className="space-y-1">
            {history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-1 rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-500">
                <span>{new Date(h.created_at).toLocaleString("ko-KR")} · {h.shipper || "-"} {h.product || ""} · 예상판가 ₩{Number(h.expected_price).toLocaleString()}/kg</span>
                <span className="flex items-center gap-2">
                  <button className="text-brand-600 hover:underline" onClick={() => loadFrom(h)}>불러오기</button>
                  <button className="text-slate-400 hover:text-red-500" onClick={() => removeHist(h.id)}>삭제</button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// 클릭해서 정렬할 수 있는 열 제목 — 항상 보이는 정렬 아이콘 버튼으로 정렬 가능함을 뚜렷하게 표시
function SortHeader({ label, active, dir, onClick }: { label: string; active: boolean; dir: "asc" | "desc" | null; onClick: () => void }) {
  return (
    <th
      className={`th truncate transition-colors ${active ? "bg-brand-50" : ""}`}
      title="클릭하면 오름차순/내림차순으로 정렬됩니다"
    >
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 -mx-1.5 -my-0.5 transition-colors hover:bg-brand-100 ${active ? "text-brand-700" : "text-slate-600"}`}
      >
        <span>{label}</span>
        <span className={`text-xs font-bold ${active ? "text-brand-600" : "text-slate-400"}`}>
          {active ? (dir === "asc" ? "↑" : "↓") : "↕"}
        </span>
      </button>
    </th>
  );
}

export default function TradeModule({ config }: { config: Config }) {
  const { items, loading, reload, setItems } = useList<any>(config.endpoint);
  const [open, setOpen] = useState(false);
  const [row, setRow] = useState<any>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [dateSort, setDateSort] = useState<{ key: "contract_date" | "etd" | "eta"; dir: "asc" | "desc" } | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [partnerNames, setPartnerNames] = useState<string[]>([]);
  useEffect(() => { api.get("/partners").then((r: any) => setPartnerNames((r.items || []).map((p: any) => p.name))).catch(() => {}); }, []);
  // BL번호/메모는 평소엔 숨겨두고, 클릭한 것만 펼쳐서 보여준다 (행 펼침칸이 너무 커지지 않도록)
  const [openSubPanels, setOpenSubPanels] = useState<Set<string>>(new Set());
  // 품질규격에서 입력 중인 AV/IV/S 값을 저장 전에도 원가계산 쪽에 바로 반영하기 위한 건별 임시 저장소
  const [qualityDraft, setQualityDraft] = useState<Record<number, Record<string, string>>>({});
  // 품질규격/원가계산 중 나중에 연 패널이 항상 위쪽에 보이도록 건별로 순서를 기억한다
  const [calcPanelOrder, setCalcPanelOrder] = useState<Record<number, "quality" | "price">>({});
  function toggleSubPanel(key: string) {
    setOpenSubPanels((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  // 품질규격/원가계산 패널은 둘 다 펼쳐지면 길어져서, 새로 연 패널이 화면에 바로(스크롤 없이) 보이도록 맨 위로 올리고 스크롤까지 같이 해준다
  function toggleSubPanelAndScroll(key: string) {
    const willOpen = !openSubPanels.has(key);
    toggleSubPanel(key);
    const m = key.match(/^(quality|price)_(\d+)$/);
    if (willOpen && m) {
      const [, type, idStr] = m;
      setCalcPanelOrder((prev) => ({ ...prev, [Number(idStr)]: type as "quality" | "price" }));
    }
    if (willOpen) {
      setTimeout(() => {
        document.getElementById(`subpanel_${key}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 80);
    }
  }

  const lcLabel = config.lcLabel || "LC개설";
  const partnerFilterCols = [
    { key: "material_name", label: "원료명" },
    { key: config.partnerKey, label: config.partnerLabel },
    { key: "lc_bank", label: lcLabel },
    { key: "quantity", label: "물량(MT)" },
    { key: "unit_price", label: "단가" },
  ];

  let filtered = items.filter((r: any) => {
    for (const f of partnerFilterCols) {
      const sel = filters[f.key];
      if (sel && (r[f.key] || "").toString().trim() !== sel) return false;
    }
    if (filters.status && dispStatus(r) !== filters.status) return false;
    return true;
  });
  if (!dateSort) {
    // 기본: 계약 순서 (최근 계약이 위)
    filtered = [...filtered].sort((a, b) => (b.contract_date || b.created_at || "").localeCompare(a.contract_date || a.created_at || "") || b.id - a.id);
  } else {
    const { key, dir } = dateSort;
    filtered = [...filtered].sort((a, b) => {
      const av = a[key] || "", bv = b[key] || "";
      if (!av && !bv) return 0;
      if (!av) return 1;
      if (!bv) return -1;
      return dir === "asc" ? av.localeCompare(bv) : bv.localeCompare(av);
    });
  }

  const shown = showAll ? filtered : filtered.slice(0, PAGE_SIZE);
  const hiddenCount = filtered.length - shown.length;

  function toggleDateSort(key: "contract_date" | "etd" | "eta") {
    setDateSort((s) => {
      if (!s || s.key !== key) return { key, dir: "asc" };
      if (s.dir === "asc") return { key, dir: "desc" };
      return null;
    });
  }
  const activeFilterCount = Object.values(filters).filter(Boolean).length;

  function openNew() { setRow({ unit: "MT", currency: "USD" }); setOpen(true); }
  // 비슷한 계약 복제: 원료·거래처·물량·단가·조건은 그대로, 날짜·BL·LC번호는 비우고 계약일은 오늘로
  function openCopy(r: any) {
    const t = new Date();
    const today = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
    setRow({
      _copyOf: r.material_name,
      contract_date: today, material_name: r.material_name, [config.partnerKey]: r[config.partnerKey], lc_bank: r.lc_bank,
      quantity: r.quantity ?? "", unit: r.unit || "MT", unit_price: r.unit_price ?? "", currency: r.currency || "USD",
      incoterms: r.incoterms || "", payment_type: r.payment_type || "", note: r.note || "",
    });
    setOpen(true);
  }

  async function save() {
    const body: any = {
      contract_date: row.contract_date, contract_no: row.contract_no, material_name: row.material_name, lc_bank: row.lc_bank, lc_no: row.lc_no,
      quantity: num(row.quantity), unit: row.unit, unit_price: num(row.unit_price), currency: row.currency,
      incoterms: row.incoterms, payment_type: row.payment_type,
      etd: row.etd, eta: row.eta, note: row.note,
    };
    body[config.partnerKey] = row[config.partnerKey];
    await api.post(config.endpoint, body);
    setOpen(false);
    reload();
  }
  async function remove(r: any) {
    if (!confirm("삭제하시겠습니까?")) return;
    await api.del(`${config.endpoint}/${r.id}`);
    reload();
  }

  async function commitField(r: any, field: string, value: any) {
    let body: any;
    if (field === "quantity" || field === "unit_price") {
      body = {
        quantity: field === "quantity" ? num(value) : num(r.quantity),
        unit_price: field === "unit_price" ? num(value) : num(r.unit_price),
      };
    } else {
      body = { [field]: value === "" ? null : value };
    }
    try {
      const res = await api.put(`${config.endpoint}/${r.id}`, body);
      setItems((prev: any[]) => prev.map((x) => (x.id === r.id ? res.item : x)));
    } catch (e: any) {
      alert(e.message);
      reload();
    }
  }

  async function setStage(r: any, stageValue: string) {
    if (config.kind === "import" && stageValue === "stored" && r.status !== "stored") {
      if (!confirm(`${r.material_name} ${r.quantity ?? ""}${r.unit || ""} 을(를) 재고에 입고 처리할까요?`)) return;
      await api.post(`${config.endpoint}/${r.id}/receive`, {});
      reload();
    } else {
      await commitField(r, "status", stageValue);
    }
  }

  // ETD(출항일)가 오늘이거나 지났는데 아직 "계약" 단계면 이미 선적된 것으로 보고 자동으로 "선적" 단계로 넘긴다
  const autoAdvancedRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (!items || items.length === 0) return;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (const r of items) {
      if (r.status === "contracted" && r.etd && !autoAdvancedRef.current.has(r.id)) {
        const etdDate = new Date(r.etd);
        if (!Number.isNaN(etdDate.getTime())) {
          etdDate.setHours(0, 0, 0, 0);
          if (etdDate <= today) {
            autoAdvancedRef.current.add(r.id);
            setStage(r, "shipped");
          }
        }
      }
    }
  }, [items]);

  const [backingUp, setBackingUp] = useState(false);
  async function backfillBackup() {
    if (!confirm(`지금까지 올라온 첨부파일을 전부 파일함(자동 백업 → ${config.title} → 거래처명 → 계약별 폴더)에 백업/정리할까요?\n이미 올바른 위치에 백업된 파일은 건너뜁니다.`)) return;
    setBackingUp(true);
    try {
      const r = await api.post(`/files/backfill-trade-backup?kind=${config.kind}`, {});
      alert(`백업 완료: 총 ${r.total}건 중 신규 백업 ${r.backed_up}건, 폴더 이동 ${r.moved}건, 이미 정상 ${r.skipped}건, 실패 ${r.failed}건`);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBackingUp(false);
    }
  }

  return (
    <div>
      <PageHeader title={config.title} subtitle={config.subtitle}
        action={
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={backfillBackup} disabled={backingUp}>
              {backingUp ? "백업 중..." : "📁 기존 파일 전체 백업"}
            </button>
            <button className="btn-primary" onClick={openNew}>+ 신규 등록</button>
          </div>
        } />
      {loading ? <Spinner /> : items.length === 0 ? <Empty /> : (
        <div className="card">
          <div className="flex items-center gap-3 px-4 py-1.5 text-xs text-slate-400">
            <select className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-600" value={filters.status || ""}
              onChange={(e) => setFilters((p) => ({ ...p, status: e.target.value }))}>
              <option value="">상태 (전체)</option>
              {DISP.map((s) => <option key={s.k} value={s.k}>{s.l}</option>)}
            </select>
            {activeFilterCount > 0 && (
              <button className="text-brand-600 hover:underline" onClick={() => setFilters({})}>필터 초기화</button>
            )}
            <span className="ml-auto">{filtered.length}건 표시 (전체 {items.length}건)</span>
          </div>
          <datalist id="partner-names">{partnerNames.map((n) => <option key={n} value={n} />)}</datalist>
          <div className="overflow-x-auto">
          <table className="table-compact w-full table-fixed">
            <colgroup>
              <col style={{ width: 84 }} />
              <col style={{ width: 92 }} />
              <col style={{ width: 150 }} />
              <col style={{ width: 140 }} />
              <col style={{ width: 150 }} />
              <col style={{ width: 95 }} />
              <col style={{ width: 138 }} />
              <col style={{ width: 92 }} />
              <col style={{ width: 98 }} />
              <col style={{ width: 58 }} />
            </colgroup>
            <thead><tr>
              <th className="th">상태</th>
              <SortHeader label="계약일자" active={dateSort?.key === "contract_date"} dir={dateSort?.key === "contract_date" ? dateSort.dir : null} onClick={() => toggleDateSort("contract_date")} />
              <FilterHeader label="원료명" value={filters.material_name || ""} options={uniqueOptions(items, "material_name")} onChange={(v) => setFilters((p) => ({ ...p, material_name: v }))} />
              <FilterHeader label={config.partnerLabel} value={filters[config.partnerKey] || ""} options={uniqueOptions(items, config.partnerKey)} onChange={(v) => setFilters((p) => ({ ...p, [config.partnerKey]: v }))} />
              <FilterHeader label={lcLabel} value={filters.lc_bank || ""} options={uniqueOptions(items, "lc_bank")} onChange={(v) => setFilters((p) => ({ ...p, lc_bank: v }))} />
              <FilterHeader label="물량(MT)" value={filters.quantity || ""} options={uniqueOptions(items, "quantity", true)} onChange={(v) => setFilters((p) => ({ ...p, quantity: v }))} />
              <FilterHeader label="단가/총액" value={filters.unit_price || ""} options={uniqueOptions(items, "unit_price", true)} onChange={(v) => setFilters((p) => ({ ...p, unit_price: v }))} />
              <SortHeader label="ETD" active={dateSort?.key === "etd"} dir={dateSort?.key === "etd" ? dateSort.dir : null} onClick={() => toggleDateSort("etd")} />
              <SortHeader label="ETA" active={dateSort?.key === "eta"} dir={dateSort?.key === "eta" ? dateSort.dir : null} onClick={() => toggleDateSort("eta")} />
              <th className="th"></th>
            </tr></thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td className="td text-center text-slate-400" colSpan={10}>조건에 맞는 데이터가 없습니다</td></tr>
              ) : shown.map((r) => (

                    <Fragment key={r.id}>
                      <tr className="cursor-pointer border-b border-slate-100 hover:bg-slate-50"
                        onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}>
                        <td className="td"><StatusChip r={r} /></td>
                        <td className="td overflow-hidden px-1">
                          <CompactDateCell value={r.contract_date} onCommit={(v) => commitField(r, "contract_date", v)} showWeekday />
                        </td>
                        <td className="td"><EditableCell value={r.material_name} onCommit={(v) => commitField(r, "material_name", v)} className="font-medium" /></td>
                        <td className="td"><EditableCell list="partner-names" value={r[config.partnerKey]} onCommit={(v) => commitField(r, config.partnerKey, v)} /></td>
                        <td className="td">
                          <EditableCell list="partner-names" value={r.lc_bank} onCommit={(v) => commitField(r, "lc_bank", v)} />
                        </td>
                        <td className="td overflow-hidden">
                          <div className="flex items-center gap-0.5">
                            <EditableCell type="number" value={r.quantity} onCommit={(v) => commitField(r, "quantity", v)} width={44} />
                            <span className="shrink-0 text-xs text-slate-400">{r.unit || "MT"}</span>
                          </div>
                        </td>
                        <td className="td overflow-hidden">
                          <div className="flex items-center gap-1">
                            <EditableCell value={r.currency} onCommit={(v) => commitField(r, "currency", v)} width={44} />
                            <EditableCell type="number" value={r.unit_price} onCommit={(v) => commitField(r, "unit_price", v)} width={70} />
                          </div>
                          <div className="truncate px-1.5 text-xs text-slate-400">{r.total_price ? `총 ${r.currency} ${fmt(r.total_price)}` : ""}</div>
                          <div className="flex items-center gap-1 px-1" onClick={(e) => e.stopPropagation()}>
                            <select className="w-[52px] shrink-0 rounded border border-slate-200 bg-white px-0.5 py-0.5 text-[10px] text-slate-600"
                              value={r.incoterms || ""} onChange={(e) => commitField(r, "incoterms", e.target.value)}>
                              <option value="">조건</option>
                              {INCOTERMS.map((v) => <option key={v} value={v}>{v}</option>)}
                            </select>
                            <select className="w-[48px] shrink-0 rounded border border-slate-200 bg-white px-0.5 py-0.5 text-[10px] text-slate-600"
                              value={r.payment_type || ""} onChange={(e) => commitField(r, "payment_type", e.target.value)}>
                              <option value="">결제</option>
                              {PAYMENT_TYPES.map((v) => <option key={v} value={v}>{v}</option>)}
                            </select>
                          </div>
                        </td>
                        <td className="td overflow-hidden px-1"><CompactDateCell value={r.etd} onCommit={(v) => commitField(r, "etd", v)} showWeekday /></td>
                        <td className="td overflow-hidden px-1"><CompactDateCell value={r.eta} onCommit={(v) => commitField(r, "eta", v)} showWeekday /></td>
                        <td className="td text-right whitespace-nowrap px-1">
                          <button className="mr-1.5 text-xs text-slate-400 hover:text-brand-600" onClick={(e) => { e.stopPropagation(); openCopy(r); }} title="이 계약 복제해서 새로 등록">
                            <span className="material-symbols-outlined text-[16px]">content_copy</span>
                          </button>
                          <button className="text-xs text-red-500 hover:underline" onClick={(e) => { e.stopPropagation(); remove(r); }} title="삭제">
                            <span className="material-symbols-outlined text-[16px]">delete</span>
                          </button>
                        </td>
                      </tr>
                      {expandedId === r.id && (
                        <tr>
                          <td colSpan={10} className="border-b border-outline-variant bg-surface-container-low px-4 py-4">
                            <DealInfo r={r} kind={config.kind} onCommit={(f, v) => commitField(r, f, v)} onStage={(v) => setStage(r, v)} />
                            <div className="mt-2 flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                              <button type="button"
                                className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${openSubPanels.has(`note_${r.id}`) ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-500 hover:bg-slate-100"}`}
                                onClick={() => toggleSubPanel(`note_${r.id}`)}>
                                📝 메모{r.note ? " ✓" : ""}
                              </button>
                              {config.kind === "import" && (
                                <>
                                  <button type="button"
                                    className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${openSubPanels.has(`quality_${r.id}`) ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-500 hover:bg-slate-100"}`}
                                    onClick={() => toggleSubPanelAndScroll(`quality_${r.id}`)}>
                                    🧪 품질규격
                                  </button>
                                  <button type="button"
                                    className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${openSubPanels.has(`price_${r.id}`) ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-500 hover:bg-slate-100"}`}
                                    onClick={() => toggleSubPanelAndScroll(`price_${r.id}`)}>
                                    💰 원가계산
                                  </button>
                                </>
                              )}
                            </div>
                            {openSubPanels.has(`note_${r.id}`) && (
                              <NoteBox value={r.note} onCommit={(v) => commitField(r, "note", v)} />
                            )}
                            {(() => {
                              // 나중에 연 패널(품질규격/원가계산)이 항상 위쪽에 보이도록 순서를 맞춰서 렌더링
                              const quality = openSubPanels.has(`quality_${r.id}`) && (
                                <div className="mt-3 scroll-mt-20" id={`subpanel_quality_${r.id}`} key="quality">
                                  <QualityPanel entityType={config.entityType} entityId={r.id} draft={qualityDraft[r.id]}
                                    onDraftChange={(m) => setQualityDraft((p) => ({ ...p, [r.id]: m }))} />
                                </div>
                              );
                              const price = openSubPanels.has(`price_${r.id}`) && (
                                <div className="mt-3 scroll-mt-20" id={`subpanel_price_${r.id}`} key="price">
                                  <PriceCalcPanel entityType={config.entityType} entityId={r.id} defaultProduct={r.material_name} defaultQuantity={r.quantity}
                                    defaultShipper={r[config.partnerKey]} defaultIncoterms={r.incoterms} defaultContractPrice={r.unit_price} qualityDraft={qualityDraft[r.id]} />
                                </div>
                              );
                              return calcPanelOrder[r.id] === "price" ? <>{price}{quality}</> : <>{quality}{price}</>;
                            })()}
                            <div className="mt-3 grid gap-3 sm:grid-cols-3">
                              <AttachmentPanel entityType={config.entityType} entityId={r.id} category="contract" label="📄 계약서" />
                              <AttachmentPanel entityType={config.entityType} entityId={r.id} category="shipping_docs" label="🚢 선적서류" />
                              <AttachmentPanel entityType={config.entityType} entityId={r.id} category="settlement" label="💰 정산서류" />
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
              ))}
              {hiddenCount > 0 && (
                <tr><td colSpan={10} className="p-0">
                  <button className="flex w-full items-center justify-center gap-1 py-2.5 text-[13px] font-medium text-secondary hover:bg-surface-container-low" onClick={() => setShowAll(true)}>
                    <span className="material-symbols-outlined text-[18px]">expand_more</span>더보기 ({hiddenCount}건 더)
                  </button>
                </td></tr>
              )}
              {showAll && filtered.length > PAGE_SIZE && (
                <tr><td colSpan={10} className="p-0">
                  <button className="flex w-full items-center justify-center gap-1 py-2.5 text-[13px] font-medium text-on-surface-variant hover:bg-surface-container-low" onClick={() => setShowAll(false)}>
                    <span className="material-symbols-outlined text-[18px]">expand_less</span>접기
                  </button>
                </td></tr>
              )}
            </tbody>
          </table>
          </div>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title={row?._copyOf ? `복제해서 새로 등록 — ${row._copyOf}` : "신규 등록"} wide>
        {row && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="계약일자"><input type="date" className="input" value={row.contract_date || ""} onChange={(e) => setRow({ ...row, contract_date: e.target.value })} /></Field>
              <Field label="원료명"><input className="input" value={row.material_name || ""} onChange={(e) => setRow({ ...row, material_name: e.target.value })} /></Field>
              <Field label={config.partnerLabel}><input className="input" list="partner-names" value={row[config.partnerKey] || ""} onChange={(e) => setRow({ ...row, [config.partnerKey]: e.target.value })} /></Field>
              <Field label={`${lcLabel} 회사/은행`}><input className="input" list="partner-names" value={row.lc_bank || ""} onChange={(e) => setRow({ ...row, lc_bank: e.target.value })} /></Field>
              <Field label="계약번호"><input className="input" value={row.contract_no || ""} onChange={(e) => setRow({ ...row, contract_no: e.target.value })} /></Field>
              <Field label="LC번호"><input className="input" value={row.lc_no || ""} onChange={(e) => setRow({ ...row, lc_no: e.target.value })} /></Field>
              <Field label="물량"><input type="number" className="input" value={row.quantity ?? ""} onChange={(e) => setRow({ ...row, quantity: e.target.value })} /></Field>
              <Field label="단위"><input className="input" value={row.unit || ""} onChange={(e) => setRow({ ...row, unit: e.target.value })} /></Field>
              <Field label="통화"><input className="input" value={row.currency || ""} onChange={(e) => setRow({ ...row, currency: e.target.value })} /></Field>
              <Field label="단가"><input type="number" className="input" value={row.unit_price ?? ""} onChange={(e) => setRow({ ...row, unit_price: e.target.value })} /></Field>
              <Field label="인코텀즈">
                <select className="input" value={row.incoterms || ""} onChange={(e) => setRow({ ...row, incoterms: e.target.value })}>
                  <option value="">선택</option>
                  {INCOTERMS.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </Field>
              <Field label="거래 종류">
                <select className="input" value={row.payment_type || ""} onChange={(e) => setRow({ ...row, payment_type: e.target.value })}>
                  <option value="">선택</option>
                  {PAYMENT_TYPES.map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </Field>
              <Field label="ETD (출항)"><input type="date" className="input" value={row.etd || ""} onChange={(e) => setRow({ ...row, etd: e.target.value })} /></Field>
              <Field label="ETA (도착)"><input type="date" className="input" value={row.eta || ""} onChange={(e) => setRow({ ...row, eta: e.target.value })} /></Field>
            </div>
            <Field label="메모"><textarea className="input" rows={2} value={row.note || ""} onChange={(e) => setRow({ ...row, note: e.target.value })} /></Field>
            {row._copyOf && <p className="rounded bg-brand-50 px-3 py-2 text-xs text-brand-700">기존 계약 내용을 복사해 왔어요. 계약일·물량·단가·ETD/ETA 등 달라진 부분만 고쳐서 등록하세요. (BL·LC번호, 서류는 복사되지 않아요)</p>}
            <p className="text-xs text-slate-400">등록 후 목록에서 행을 클릭하면 계약서·선적서류를 바로 첨부할 수 있어요.</p>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setOpen(false)}>취소</button>
              <button className="btn-primary" onClick={save} disabled={!row.material_name}>등록</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function num(v: any) { return v === "" || v == null ? null : Number(v); }
function fmt(v: number) { return Number(v).toLocaleString(); }

// 거래 정보 — 계약 · L/C · 선적 · 통관/입고를 정해진 칸으로 (메모에 섞어 쓰지 않도록)
function DealInfo({ r, kind, onCommit, onStage }: { r: any; kind: string; onCommit: (field: string, v: string) => void; onStage: (v: string) => void }) {
  const F = ({ label, field, type = "text", placeholder }: { label: string; field: string; type?: string; placeholder?: string }) => (
    <label className="grid grid-cols-[88px_1fr] items-center gap-2">
      <span className="text-[12px] text-on-surface-variant">{label}</span>
      <EditableCell type={type} value={r[field]} placeholder={placeholder || "-"} onCommit={(v) => onCommit(field, v)} className="!text-[13px]" />
    </label>
  );
  const Box = ({ title, icon, children }: { title: string; icon: string; children: any }) => (
    <div className="rounded-lg border border-outline-variant bg-white p-3">
      <div className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-on-surface">
        <span className="material-symbols-outlined text-[17px] text-on-surface-variant">{icon}</span>{title}
      </div>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <div className="mb-2 flex items-center gap-2">
        <span className="text-[13px] font-semibold text-on-surface">거래 정보</span>
        <StatusChip r={r} />
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Box title="계약" icon="description">
          <F label="계약번호" field="contract_no" placeholder="예: SC-001/NMS" />
          <F label="계약일" field="contract_date" type="date" />
          <F label="인코텀즈" field="incoterms" placeholder="FOB / CFR / CIF" />
          <F label="결제" field="payment_type" placeholder="LC / TT" />
        </Box>
        <Box title="L/C" icon="account_balance">
          <F label="L/C 번호" field="lc_no" />
          <F label="개설일" field="lc_open_date" type="date" />
          <F label="최종 선적일" field="lc_latest_shipment" type="date" />
          <F label="유효기일" field="lc_expiry" type="date" />
        </Box>
        <Box title="선적" icon="directions_boat">
          <F label="선박·항차" field="vessel" />
          <F label="B/L 번호" field="bl_no" />
          <F label="선적항" field="pol" placeholder="예: Vizag" />
          <F label="도착항" field="pod" placeholder="예: Busan" />
        </Box>
        <Box title={kind === "import" ? "통관 · 입고" : "통관 · 출고"} icon="inventory">
          <F label="신고번호" field="customs_no" />
          <F label="통관일" field="customs_date" type="date" />
          <label className="grid grid-cols-[88px_1fr] items-center gap-2">
            <span className="text-[12px] text-on-surface-variant">세부 단계</span>
            <select className="rounded border border-transparent bg-transparent px-1 py-1 text-[13px] hover:border-outline-variant focus:border-secondary"
              value={STAGES.some((x) => x.v === r.status) ? r.status : STAGES[stageIdx(r.status)].v} onChange={(e) => onStage(e.target.value)}>
              {STAGES.map((x) => <option key={x.v} value={x.v}>{x.l}</option>)}
            </select>
          </label>
        </Box>
      </div>
    </div>
  );
}
