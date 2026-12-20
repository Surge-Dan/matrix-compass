import type { OperationsPage } from "../navigation/desktop-sidebar";
import { ImportWorkspace } from "./operations-modules";
import { AccountsWorkspace, ContentsWorkspace, FinanceWorkspace } from "./records-workspace";
import { ReflectionWorkspace } from "./reflection-workspace";
import { SafetyWorkspace } from "./safety-workspace";
import { ImportHistory } from "./import-history";

export function WorkflowsModule({ page, onNavigate }: { page: OperationsPage; onNavigate(page: OperationsPage): void }) {
  if (page === "accounts") return <AccountsWorkspace />;
  if (page === "contents" || page === "calendar") return <ContentsWorkspace calendar={page === "calendar"} />;
  if (page === "finance") return <FinanceWorkspace />;
  if (page === "reviews") return <ReflectionWorkspace />;
  if (page === "sources") return <><ImportWorkspace /><ImportHistory onNavigate={onNavigate} /></>;
  return <SafetyWorkspace />;
}
