"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BootstrapData } from "../../lib/application/get-bootstrap";
import { OPERATIONS_NAVIGATION, type OperationsPage } from "../navigation/desktop-sidebar";
import { OperationsView } from "./operations-view";
import { useColorTheme } from "../theme/theme-toggle";

interface BootstrapResponse {
  data?: BootstrapData;
  error?: { message?: string; requestId?: string };
}

const subscribeNavigation = (notify: () => void) => { window.addEventListener("hashchange", notify); return () => window.removeEventListener("hashchange", notify); };
const currentPage = (): OperationsPage => { const hash = window.location.hash.slice(1); return OPERATIONS_NAVIGATION.find((item) => item.id === hash)?.id ?? "overview"; };
const serverPage = (): OperationsPage => "overview";
const navigate = (page: OperationsPage) => { window.location.hash = page; };

export function OperationsApp() {
  const { theme, toggleTheme } = useColorTheme();
  const [data, setData] = useState<BootstrapData | null>(null);
  const activePage = useSyncExternalStore(subscribeNavigation, currentPage, serverPage);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);

  const isOverview = activePage === "overview";
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current && !isOverview) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/bootstrap", {
          cache: "no-store",
          signal: controller.signal,
        });
        const body = (await response.json()) as BootstrapResponse;
        if (!response.ok || !body.data) {
          setRequestId(body.error?.requestId ?? null);
          throw new Error(body.error?.message ?? "经营数据暂时无法加载，请稍后重试。");
        }
        if (controller.signal.aborted) return;
        initialized.current = true;
        setData(body.data);
        setError(null);
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === "AbortError") return;
        setError(caught instanceof Error && /[\u3400-\u9fff]/.test(caught.message) ? caught.message : "无法连接本地服务，请确认服务已启动后重试。");
      } finally {
        document.documentElement.dataset.operationsHydrated = "true";
      }
    }
    void load();
    return () => controller.abort();
  }, [isOverview]);

  if (error) {
    return (
      <main className="state-page">
        <section className="state-panel error-panel" role="alert">
          {requestId ? <p className="request-id">问题编号：{requestId}</p> : null}
          <h1>经营数据暂时没有响应</h1><p>{error}</p>
          <button type="button" className="primary-action" onClick={() => window.location.reload()}>重新加载</button>
        </section>
      </main>
    );
  }
  if (!data) {
    return <main className="state-page" aria-label="正在加载经营数据" aria-busy="true"><div><div className="state-orbit" /><h1>正在读取本地经营库</h1></div></main>;
  }
  return (
    <OperationsView
      data={data}
      activePage={activePage}
      theme={theme}
      onToggleTheme={toggleTheme}
      notice={notice}
      onNavigate={(page) => { navigate(page); setNotice(null); }}
      onAction={(action) => {
        if (action === "create-manually") {
          navigate("accounts");
          setNotice(null);
          return;
        }
        navigate("sources");
        setNotice(action === "connect-feishu" ? "飞书连接器暂未启用；你可以先在这里导入飞书多维表格导出的 CSV/XLSX。" : null);
      }}
    />
  );
}
