import type { ColorTheme } from "../../lib/color-theme";
import { ThemeToggle } from "../theme/theme-toggle";

export type OperationsPage =
  | "overview"
  | "calendar"
  | "contents"
  | "finance"
  | "accounts"
  | "reviews"
  | "sources"
  | "settings";

export const OPERATIONS_NAVIGATION: Array<{
  id: OperationsPage;
  label: string;

}> = [
  { id: "overview", label: "经营总览" },
  { id: "calendar", label: "发布排期" },
  { id: "contents", label: "发布记录" },
  { id: "finance", label: "收入管理" },
  { id: "accounts", label: "账号与选题" },
  { id: "reviews", label: "复盘实验" },
  { id: "sources", label: "数据导入与同步" },
  { id: "settings", label: "备份与安全" },
];

const glyphs: Record<OperationsPage | "more", string> = {
  overview:"M3 3h7v10H3zM14 3h7v6h-7zM3 17h7v4H3zM14 13h7v8h-7z",
  calendar:"M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 14h2m4 0h2",
  contents:"M5 3h10l4 4v14H5zM14 3v5h5M9 12h6m-6 4h5",
  finance:"M3 7h18v13H3zM3 7l14-4v4M21 12h-6v4h6",
  accounts:"M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",
  reviews:"M9 3h6M10 3v7L4 20q0 1 1 1h14q1 0 1-1l-6-10V3M8 14h8",
  sources:"M3 7h17l-4-4M21 17H4l4 4",
  settings:"M12 3 4 6v6q0 6 8 10 8-4 8-10V6zM9 12l2 2 4-5",
  more:"M5 12h1m6 0h1m6 0h1",
};
export function NavGlyph({page}:{page:keyof typeof glyphs}) {
  return <svg aria-hidden="true" className="nav-glyph" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[page]}/></svg>;
}

export function BrandMark() {
  return <span className="brand-mark" aria-hidden="true"><svg width="32" height="32" viewBox="0 0 32 32" fill="none">
    <path fill="white" fillRule="evenodd" d="M5 7h12v2h4v3h3v10h-3v3h-4v2H5v-3h2V10H5zM11 11v12h6v-2h3v-8h-3v-2z"/>
    <path fill="#ffcf59" d="M24 2h2v3h3v2h-3v3h-2V7h-3V5h3z"/></svg></span>;
}

export function DesktopSidebar({
  activePage,
  onNavigate,
  theme = "light",
  onToggleTheme = () => undefined,
}: {
  activePage: OperationsPage;
  onNavigate(page: OperationsPage): void;
  theme?: ColorTheme;
  onToggleTheme?(): void;
}) {
  return (
    <aside className="operations-sidebar" aria-label="应用侧栏">
      <div className="operations-brand">
        <BrandMark />
        <div><strong>Daniel的创作基地</strong><small>自媒体运营管理平台</small></div>
      </div>
      <p>经营工作台</p>
      <nav aria-label="主导航">
        {OPERATIONS_NAVIGATION.slice(0, 6).map((item) => (
          <button
            type="button"
            key={item.id}
            aria-label={item.label}
            aria-current={activePage === item.id ? "page" : undefined}
            onClick={() => onNavigate(item.id)}
          >
            <NavGlyph page={item.id} />{item.label}
          </button>
        ))}
      </nav>
      <div className="operations-system-nav">
        {OPERATIONS_NAVIGATION.slice(6).map((item) => (
          <button
            type="button"
            key={item.id}
            aria-label={item.label}
            aria-current={activePage === item.id ? "page" : undefined}
            onClick={() => onNavigate(item.id)}
          >
            <NavGlyph page={item.id} />{item.label}
          </button>
        ))}
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </div>
    </aside>
  );
}
