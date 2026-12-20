import { NavGlyph, OPERATIONS_NAVIGATION, type OperationsPage } from "./desktop-sidebar";
import { useState } from "react";

const MOBILE_NAVIGATION: Array<{ id: OperationsPage; label: string }> = [
  { id: "overview", label: "总览" },
  { id: "calendar", label: "日程" },
  { id: "contents", label: "内容" },
  { id: "finance", label: "收入" },
  { id: "sources", label: "更多" },
];

export function MobileNav({
  activePage,
  onNavigate,
}: {
  activePage: OperationsPage;
  onNavigate(page: OperationsPage): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const morePages = OPERATIONS_NAVIGATION.slice(4);
  return (
    <nav className="operations-mobile-nav" aria-label="移动端主导航">
      {expanded ? <div className="fw-mobile-more" aria-label="更多模块"><button type="button" className="text-button" onClick={() => setExpanded(false)}>关闭菜单</button>{morePages.map((item) => <button type="button" key={item.id} onClick={() => { setExpanded(false); onNavigate(item.id); }}>{item.label}</button>)}</div> : null}
      {MOBILE_NAVIGATION.map((item) => (
        <button
          type="button"
          key={item.id}
          aria-current={(item.id==="sources"?morePages.some(p=>p.id===activePage):activePage === item.id) ? "page" : undefined}
          aria-expanded={item.id === "sources" ? expanded : undefined}
          onClick={() => { if (item.id === "sources") setExpanded(!expanded); else { setExpanded(false); onNavigate(item.id); } }}
        >
          <NavGlyph page={item.id==="sources"?"more":item.id} />
          {item.label}
        </button>
      ))}
    </nav>
  );
}
