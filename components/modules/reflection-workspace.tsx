"use client";

import { RecordsManager, type WorkspaceConfig } from "./workspace-shared";

const reviewConfig: WorkspaceConfig = {
  endpoint: "reviews", title: "内容复盘", singular: "复盘", description: "围绕账号或作品，记录证据、问题与下一步行动。", titleKey: "title", statusKey: "status", linked: true,
  statuses: [["open", "待跟进"], ["in-progress", "跟进中"], ["done", "已完成"], ["archived", "已归档"]],
  fields: [
    { key: "title", label: "复盘标题", required: true }, { key: "accountId", label: "关联账号", type: "account" }, { key: "contentId", label: "关联作品", type: "content" },
    { key: "status", label: "复盘状态", type: "select", options: [["open", "待跟进"], ["in-progress", "跟进中"], ["done", "已完成"], ["archived", "已归档"]], initial: "open", required: true },
    { key: "reviewedAt", label: "复盘时间", type: "datetime-local" }, { key: "highlight", label: "亮点", type: "textarea" }, { key: "problem", label: "问题", type: "textarea" }, { key: "hypothesis", label: "假设", type: "textarea" }, { key: "evidence", label: "证据", type: "textarea" }, { key: "nextAction", label: "下一步", type: "textarea" },
  ],
};
const experimentConfig: WorkspaceConfig = {
  endpoint: "experiments", title: "增长实验", singular: "实验", description: "明确变量、对照与核心指标，用结果验证假设。", titleKey: "name", statusKey: "status",
  statuses: [["draft", "草稿"], ["running", "进行中"], ["completed", "已完成"], ["cancelled", "已取消"]],
  fields: [
    { key: "name", label: "实验名称", required: true }, { key: "status", label: "实验状态", type: "select", options: [["draft", "草稿"], ["running", "进行中"], ["completed", "已完成"], ["cancelled", "已取消"]], initial: "draft", required: true },
    { key: "goal", label: "目标", type: "textarea", required: true }, { key: "hypothesis", label: "假设", type: "textarea", required: true }, { key: "variable", label: "变量", required: true }, { key: "control", label: "对照" }, { key: "primaryMetric", label: "核心指标", required: true }, { key: "guardrailMetric", label: "护栏指标" },
    { key: "startsAt", label: "开始时间", type: "datetime-local" }, { key: "endsAt", label: "结束时间", type: "datetime-local" }, { key: "result", label: "结果", type: "textarea" }, { key: "conclusion", label: "结论", type: "textarea" },
  ],
};
export function ReflectionWorkspace() { return <div className="cw-reflection"><RecordsManager config={reviewConfig} /><RecordsManager config={experimentConfig} /></div>; }
