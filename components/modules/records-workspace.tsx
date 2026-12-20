"use client";

import { ContentMetricsEditor } from "./content-metrics-editor";
import { RecordsManager, platformChoices, type Choices, type WorkspaceConfig, type WorkspaceRow } from "./workspace-shared";

const accountStatuses: Choices = [["active", "正常"], ["paused", "暂停"], ["archived", "归档"]];
const stages: Choices = [["idea", "选题中"], ["creating", "创作中"], ["scheduled", "待发布"], ["published", "已发布"], ["reviewed", "已复盘"], ["archived", "已归档"]];
const settlements: Choices = [["pending", "待结算"], ["partial", "部分结算"], ["settled", "已结算"], ["cancelled", "已取消"], ["overdue", "逾期"]];
const categories: Choices = [["brand-deal", "品牌合作"], ["platform-share", "平台分成"], ["affiliate", "联盟 / 带货"], ["course", "课程"], ["equipment", "设备成本"], ["other", "其他"]];
const accountsConfig: WorkspaceConfig = {
  endpoint: "accounts", title: "账号与选题", singular: "账号", description: "管理平台账号和经营状态；存在有效内容或财务关联时，不能删除、归档或更换平台。", titleKey: "name", statusKey: "status", statuses: accountStatuses,
  fields: [{ key: "name", label: "账号名称", required: true }, { key: "platform", label: "平台", type: "select", options: platformChoices, initial: "wechat", required: true }, { key: "status", label: "账号状态", type: "select", options: accountStatuses, initial: "active", required: true },
    {key:"positioning",label:"账号定位"}, {key:"cadence",label:"发布规则"}, {key:"currentFollowers",label:"当前粉丝量"},
    {key:"topicDirections",label:"选题方向",type:"textarea"}, {key:"monetizationPaths",label:"变现路径",type:"textarea"}],
};
const renderMetrics = (row: WorkspaceRow) => <ContentMetricsEditor contentId={row.id} />;
const contentsConfig: WorkspaceConfig = {
  endpoint: "contents", title: "发布记录", singular: "内容", description: "直接编辑单元格，离开时自动保存。点击详情补充作品表现。", titleKey: "title", statusKey: "stage", statuses: stages, linked: true, detail: renderMetrics,
  fields: [{ key: "title", label: "内容标题", required: true }, { key: "accountId", label: "关联账号", type: "account", required: true }, { key: "contentType", label: "内容类型" }, { key: "stage", label: "内容状态", type: "select", options: stages, initial: "idea", required: true }, { key: "plannedAt", label: "计划发布时间", type: "datetime-local" }, { key: "publishedAt", label: "实际发布时间", type: "datetime-local" }],
};
export const financeConfig: WorkspaceConfig = {
  endpoint: "finance", title: "收入管理", singular: "流水", description: "人民币收支与结算明细；部分结算按已收金额汇总，取消记录不计入总额。", titleKey: "note", statusKey: "settlementStatus", statuses: settlements, linked: true, finance: true,
  fields: [
    { key: "accountId", label: "关联账号", type: "account", required: true }, { key: "contentId", label: "关联作品", type: "content" },
    { key: "direction", label: "收支方向", type: "select", options: [["income", "收入"], ["expense", "支出"]], initial: "income", required: true }, { key: "category", label: "类别", type: "select", options: categories, initial: "brand-deal", required: true },
    { key: "amountMinor", label: "金额（元）", type: "money", required: true }, { key: "occurredAt", label: "发生日期", type: "date", required: true },
    { key: "settlementStatus", label: "结算状态", type: "select", options: settlements, initial: "pending", required: true }, { key: "settledAmountMinor", label: "已结算金额（元）", type: "money", initial: "0", required: true },
    { key: "expectedSettlementAt", label: "预期到账日期", type: "date" }, { key: "settledAt", label: "实际到账日期", type: "date" }, { key: "counterparty", label: "对方" }, { key: "note", label: "备注", type: "textarea" },
  ],
};
export function AccountsWorkspace() { return <RecordsManager config={accountsConfig} />; }
export function ContentsWorkspace({ calendar = false }: { calendar?: boolean }) { return <RecordsManager incomeConfig={financeConfig} key={calendar ? "calendar" : "contents"} config={calendar ? { ...contentsConfig, title: "发布排期", description: "按真实计划 / 发布时间分组，可切换月份并打开同一内容详情。", calendar: true } : contentsConfig} />; }
export function FinanceWorkspace() { return <RecordsManager config={financeConfig} />; }
