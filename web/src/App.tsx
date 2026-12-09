import { lazy, Suspense, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useAuth, ROLE_LABEL } from "./auth";
import { Spinner, Icon } from "./components/ui";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Tasks from "./pages/Tasks";
import Attendance from "./pages/Attendance";
import Calendar from "./pages/Calendar";
import Approvals from "./pages/Approvals";
import WeeklyReminder, { useWeeklyStatus, weeklyNeedsDot } from "./components/WeeklyReminder";
import PaymentNotice from "./components/PaymentNotice";
import Imports from "./pages/Imports";
import Exports from "./pages/Exports";
import Inventory from "./pages/Inventory";
import Stock from "./pages/Stock";
import Plan from "./pages/Plan";
import Flow from "./pages/Flow";
import Materials from "./pages/Materials";
import Trips from "./pages/Trips";
import Reports from "./pages/Reports";
import Users from "./pages/Users";
import Chat from "./pages/Chat";
import Meetings from "./pages/Meetings";
import Drive from "./pages/Drive";
import CalcSettings from "./pages/CalcSettings";
import Partners from "./pages/Partners";
// 지도 라이브러리(Leaflet)가 커서, 수입 지도 현황판을 열 때만 불러온다
const Settlements = lazy(() => import("./pages/Settlements"));

interface NavItem { to: string; label: string; icon: string; roles?: string[] }
// 자주 쓰는 메뉴는 항상 위에, 나머지는 "더보기"에 접어둔다 (삭제가 아니라 펼치면 그대로 사용)
const MAIN_NAV: NavItem[] = [
  { to: "/", label: "대시보드", icon: "dashboard" },
  { to: "/imports", label: "원료 수입현황", icon: "sailing" },
  { to: "/stock", label: "입출고 · 재고", icon: "inventory_2" },
  { to: "/settlements", label: "정산 관리", icon: "receipt_long" },
  { to: "/plan", label: "입찰 · 납품계획", icon: "gavel" },
  { to: "/approvals", label: "전자결재", icon: "approval" },
  { to: "/reports", label: "보고서", icon: "summarize" },
  { to: "/drive", label: "파일함", icon: "folder_shared" },
];
const MORE_NAV: { group: string; items: NavItem[] }[] = [
  { group: "Workspace", items: [
    { to: "/flow", label: "업무 흐름", icon: "account_tree" },
    { to: "/tasks", label: "업무 / 할일", icon: "task_alt" },
    { to: "/calendar", label: "일정 / 캘린더", icon: "calendar_month" },
    { to: "/attendance", label: "근태 / 출퇴근", icon: "schedule" },
  ]},
  { group: "Communication", items: [
    { to: "/chat", label: "단체 채팅", icon: "forum" },
    { to: "/meetings", label: "화상회의", icon: "videocam" },
  ]},
  { group: "Trade & Logistics", items: [
    { to: "/exports", label: "원료 수출현황", icon: "local_shipping" },
    { to: "/inventory", label: "재고관리(이전)", icon: "inventory" },
    { to: "/materials", label: "원료 / 분석결과", icon: "science" },
    { to: "/partners", label: "거래처 관리", icon: "domain" },
    { to: "/calc-settings", label: "기준정보 설정", icon: "tune" },
  ]},
  { group: "Admin", items: [
    { to: "/trips", label: "출장관리", icon: "flight" },
    { to: "/users", label: "직원관리", icon: "groups", roles: ["admin"] },
  ]},
];
const MORE_OPEN_KEY = "orca_nav_more_open";
// 왼쪽 메뉴 순서: 사용자가 [순서 편집]으로 바꾼 순서를 이 브라우저에 저장
const NAV_ORDER_KEY = "orca_nav_order";
function loadNavOrder(): string[] | null {
  try { const v = JSON.parse(localStorage.getItem(NAV_ORDER_KEY) || "null"); return Array.isArray(v) ? v : null; } catch { return null; }
}
function orderNav(items: NavItem[], order: string[] | null): NavItem[] {
  if (!order) return items;
  const byTo = new Map(items.map((i) => [i.to, i]));
  const out = order.map((t) => byTo.get(t)).filter(Boolean) as NavItem[];
  for (const i of items) if (!order.includes(i.to)) out.push(i);
  return out;
}

function NavItemLink({ i, onClose, dot }: { i: NavItem; onClose: () => void; dot?: string }) {
  return (
    <NavLink to={i.to} end={i.to === "/"} onClick={onClose}
      className={({ isActive }) => `mx-2 flex items-center gap-3 rounded-md px-3 py-2 text-[14px] transition-colors ${isActive ? "bg-secondary-container font-semibold text-on-secondary-container" : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"}`}>
      <Icon name={i.icon} size={20} />
      <span>{i.label}</span>
      {dot != null && (dot
        ? <span className="ml-auto rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">{dot}</span>
        : <span className="ml-auto h-2 w-2 rounded-full bg-secondary" title="이번 주 작성 전" />)}
    </NavLink>
  );
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, logout } = useAuth();
  // 메뉴 옆 작은 표시: 주간결산 작성 전이면 점, 대표이사는 결재 대기 주간결산 건수
  const weekly = useWeeklyStatus();
  const navDots: Record<string, string | undefined> = {};
  if (weeklyNeedsDot(weekly)) navDots["/reports"] = "";
  if (user?.role === "ceo" && weekly?.ceo_pending > 0) navDots["/approvals"] = String(weekly.ceo_pending);
  const location = useLocation();
  const inMore = MORE_NAV.some((g) => g.items.some((i) => location.pathname.startsWith(i.to)));
  const [moreOpen, setMoreOpen] = useState<boolean>(() => {
    try { return localStorage.getItem(MORE_OPEN_KEY) === "1"; } catch { return false; }
  });
  const showMore = moreOpen || inMore; // 더보기 안의 메뉴를 보고 있으면 자동으로 펼쳐 둔다
  const [order, setOrder] = useState<string[] | null>(loadNavOrder);
  const [editing, setEditing] = useState(false);
  const mainNav = orderNav(MAIN_NAV, order);
  function saveOrder(next: string[] | null) {
    setOrder(next);
    try { next ? localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(next)) : localStorage.removeItem(NAV_ORDER_KEY); } catch { /* 무시 */ }
  }
  function move(idx: number, d: number) {
    const arr = mainNav.map((i) => i.to);
    const j = idx + d;
    if (j < 0 || j >= arr.length) return;
    [arr[idx], arr[j]] = [arr[j], arr[idx]];
    saveOrder(arr);
  }
  function resetOrder() { saveOrder(null); }
  function toggleMore() {
    const next = !showMore;
    setMoreOpen(next);
    try { localStorage.setItem(MORE_OPEN_KEY, next ? "1" : "0"); } catch { /* 무시 */ }
  }
  return (
    <>
      {open && <div className="fixed inset-0 z-40 bg-primary/30 md:hidden" onClick={onClose} />}
      <aside className={`fixed left-0 top-0 z-50 flex h-screen w-[240px] flex-col border-r border-outline-variant bg-white transition-transform md:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex h-14 items-center border-b border-outline-variant px-5">
          <NavLink to="/" className="flex items-center gap-2">
            <img src="/orca-logo.png" alt="ORCA KOREA" className="h-8 w-auto" />
            <span className="text-[13px] font-semibold tracking-tight text-on-surface-variant">업무관리</span>
          </NavLink>
        </div>
        <nav className="flex-1 space-y-3 overflow-y-auto py-3 scrollbar-hide">
          <div>
            {editing ? mainNav.map((i, idx) => (
              <div key={i.to} className="flex items-center gap-3 px-4 py-2 text-on-surface-variant">
                <Icon name={i.icon} size={20} />
                <span className="mono-label flex-1 truncate">{i.label}</span>
                <button type="button" disabled={idx === 0} onClick={() => move(idx, -1)} title="위로"
                  className="flex h-7 w-7 items-center justify-center rounded hover:bg-surface-container-highest disabled:opacity-25"><Icon name="arrow_upward" size={18} /></button>
                <button type="button" disabled={idx === mainNav.length - 1} onClick={() => move(idx, 1)} title="아래로"
                  className="flex h-7 w-7 items-center justify-center rounded hover:bg-surface-container-highest disabled:opacity-25"><Icon name="arrow_downward" size={18} /></button>
              </div>
            )) : mainNav.map((i) => <NavItemLink key={i.to} i={i} onClose={onClose} dot={navDots[i.to]} />)}
            <div className="flex items-center gap-2 px-4 pt-1.5">
              <button type="button" onClick={() => setEditing(!editing)}
                className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-on-surface-variant hover:bg-surface-container-highest">
                <Icon name={editing ? "check" : "swap_vert"} size={15} />{editing ? "순서 편집 완료" : "순서 편집"}
              </button>
              {editing && <button type="button" onClick={resetOrder} className="rounded px-1.5 py-1 text-[11px] text-on-surface-variant hover:bg-surface-container-highest">기본 순서로</button>}
            </div>
          </div>
          <div className="border-t border-outline-variant pt-2">
            <button type="button" onClick={toggleMore}
              className="mx-2 flex w-[calc(100%-1rem)] items-center gap-3 rounded-md px-3 py-2 text-[13px] text-on-surface-variant hover:bg-surface-container">
              <Icon name={showMore ? "expand_less" : "expand_more"} size={20} />
              <span>{showMore ? "접기" : "더보기"}</span>
            </button>
            {showMore && (
              <div className="mt-2 space-y-4">
                {MORE_NAV.map((g) => {
                  const items = g.items.filter((i) => !i.roles || i.roles.includes(user!.role));
                  if (items.length === 0) return null;
                  return (
                    <div key={g.group}>
                      <div className="px-5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.group}</div>
                      {items.map((i) => <NavItemLink key={i.to} i={i} onClose={onClose} />)}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </nav>
        <div className="mt-auto border-t border-outline-variant p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-[13px] font-semibold text-white">
              {user!.name.charAt(0)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-on-surface">{user!.name}</div>
              <div className="truncate text-xs text-on-surface-variant">{ROLE_LABEL[user!.role] || user!.role} · {user!.department}</div>
            </div>
            <button onClick={logout} title="로그아웃" className="flex h-9 w-9 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-highest">
              <Icon name="logout" size={20} />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

function Layout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [navOpen, setNavOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      <div className="flex flex-1 flex-col overflow-hidden md:ml-[240px]">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-outline-variant bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-surface-container-low md:hidden" onClick={() => setNavOpen(true)}>
              <Icon name="menu" />
            </button>
            <div className="relative hidden sm:block">
              <Icon name="search" className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input className="h-9 w-72 rounded-md border border-outline-variant bg-surface-container-low pl-9 pr-3 text-[13px] focus:border-secondary focus:bg-white focus:outline-none focus:ring-2 focus:ring-secondary/15" placeholder="검색" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <button onClick={() => setNotifOpen((v) => !v)} title="알림"
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-surface-container-low"><Icon name="notifications" /></button>
              {notifOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setNotifOpen(false)} />
                  <div className="absolute right-0 z-40 mt-2 w-64 rounded-xl border border-outline-variant bg-surface-container-lowest p-4 shadow-xl">
                    <div className="mb-1 text-sm font-bold text-primary">알림</div>
                    <p className="text-sm text-on-surface-variant">새 알림이 없습니다.</p>
                  </div>
                </>
              )}
            </div>
            {user!.role === "admin" && (
              <button onClick={() => navigate("/users")} title="제어판 (직원관리)"
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-surface-container-low"><Icon name="settings" /></button>
            )}
            <div className="mx-2 h-8 w-px bg-outline-variant" />
            <div className="text-right">
              <p className="text-[13px] font-semibold text-on-surface">{user!.name}</p>
              <p className="text-xs text-on-surface-variant">{ROLE_LABEL[user!.role] || user!.role}</p>
            </div>
          </div>
        </header>
        <main className="main-scroll flex-1 overflow-y-auto p-4 sm:px-8 sm:py-6">
          <div className="mx-auto max-w-[1440px]">{children}</div>
        </main>
      </div>
    </div>
  );
}

export default function App() {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex min-h-screen items-center justify-center bg-background"><Spinner /></div>;
  if (!user) return <Login />;

  return (
    <Layout>
      <WeeklyReminder />
      <PaymentNotice />
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/tasks" element={<Tasks />} />
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/attendance" element={<Attendance />} />
        <Route path="/approvals" element={<Approvals />} />
        <Route path="/reports" element={<Reports />} />
        {/* 예전 주소로 들어와도 통합 보고서 화면의 해당 탭으로 연결 */}
        <Route path="/weekly" element={<Navigate to="/reports?tab=weekly" replace />} />
        <Route path="/trip-reports" element={<Navigate to="/reports?tab=trip" replace />} />
        <Route path="/chat" element={<Chat />} />
        <Route path="/meetings" element={<Meetings />} />
        <Route path="/drive" element={<Drive />} />
        <Route path="/imports" element={<Imports />} />
        <Route path="/import-map" element={<Navigate to="/imports?view=map" replace />} />
        <Route path="/plan" element={<Plan />} />
        <Route path="/flow" element={<Flow />} />
        <Route path="/settlements" element={<Suspense fallback={<Spinner />}><Settlements /></Suspense>} />
        <Route path="/funds" element={<Navigate to="/settlements" replace />} />
        <Route path="/exports" element={<Exports />} />
        <Route path="/inventory" element={<Inventory />} />
        <Route path="/stock" element={<Stock />} />
        <Route path="/materials" element={<Materials />} />
        <Route path="/calc-settings" element={<CalcSettings />} />
        <Route path="/partners" element={<Partners />} />
        <Route path="/trips" element={<Trips />} />
        {user.role === "admin" && <Route path="/users" element={<Users />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
