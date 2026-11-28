import { format } from "date-fns";
import { SHEET_COLUMNS } from "./sheet-columns";

function formatDate(value?: Date | string | null) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return format(date, "yyyy-MM-dd");
}

export function expenseToRow(doc: {
  amount: number;
  source?: string;
  category: string;
  date: Date;
  note?: string;
  paymentMode: string;
}) {
  return [
    doc.amount,
    doc.source ?? "",
    doc.category,
    formatDate(doc.date),
    doc.note ?? "",
    doc.paymentMode,
  ];
}

export function incomeToRow(doc: {
  amount: number;
  source: string;
  category?: string;
  date: Date;
  note?: string;
  paymentMode: string;
}) {
  return [
    doc.amount,
    doc.source,
    doc.category ?? "",
    formatDate(doc.date),
    doc.note ?? "",
    doc.paymentMode,
  ];
}

export function lendingToRow(doc: {
  person: string;
  type: string;
  amount: number;
  amountReturned: number;
  status: string;
  date: Date;
  dueDate?: Date | null;
  note?: string;
}) {
  return [
    doc.person,
    doc.type,
    doc.amount,
    doc.amountReturned,
    doc.status,
    formatDate(doc.date),
    formatDate(doc.dueDate),
    doc.note ?? "",
  ];
}

export function investmentToRow(doc: {
  type: string;
  name?: string;
  amountInvested: number;
  currentValue?: number;
  date: Date;
  note?: string;
  aiAnalysis?: {
    recommendation?: string;
    recommendationLabel?: string;
    summary?: string;
  };
}) {
  const currentValue = doc.currentValue ?? doc.amountInvested;
  const profitLoss = Math.round((currentValue - doc.amountInvested) * 100) / 100;
  const gainPct = doc.amountInvested > 0 ? Math.round(((profitLoss / doc.amountInvested) * 100) * 100) / 100 : 0;
  const aiText = doc.aiAnalysis?.recommendationLabel
    ? `${doc.aiAnalysis.recommendationLabel}${doc.aiAnalysis.summary ? ` - ${doc.aiAnalysis.summary}` : ""}`
    : doc.aiAnalysis?.recommendation ?? "";

  return [
    doc.type,
    doc.name ?? "",
    doc.amountInvested,
    currentValue,
    formatDate(doc.date),
    doc.note ?? "",
    profitLoss,
    `${gainPct >= 0 ? "+" : ""}${gainPct}%`,
    aiText,
  ];
}

export function bankAccountToRow(doc: {
  bankName: string;
  accountName?: string;
  accountType: string;
  last4Digits?: string;
  currentBalance: number;
  openingBalance?: number;
}) {
  return [
    doc.bankName,
    doc.accountName ?? "",
    doc.accountType,
    doc.last4Digits ?? "",
    doc.currentBalance,
    doc.openingBalance ?? 0,
  ];
}

export function headersForModule(module: keyof typeof SHEET_COLUMNS) {
  return [...SHEET_COLUMNS[module]];
}
