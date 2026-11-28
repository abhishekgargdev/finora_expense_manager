import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import connect from "@/lib/db";
import BankAccountModel from "@/models/BankAccount";
import BankTransactionModel from "@/models/BankTransaction";
import ExpenseModel from "@/models/Expense";
import IncomeModel from "@/models/Income";
import GoogleSheetsSyncModel from "@/models/GoogleSheetsSync";
import { syncDataToGoogleSheets } from "@/lib/google-sheets";

type ConfirmedBalanceItem = {
  id: string;
  balance: number;
  reason?: string;
};

export async function POST(request: NextRequest) {
  try {
    await connect();
    const session = await requireAuth();
    if (typeof session.userId !== "string") throw new Error("Unauthorized");

    const body = await request.json();
    if (!body.bankConfirmed) {
      throw new Error("Please confirm your bank balances before syncing.");
    }

    const integration = await GoogleSheetsSyncModel.findOne({ user: session.userId });
    if (!integration?.refreshToken) throw new Error("Connect your Google account first.");
    if (!integration.spreadsheetId) throw new Error("Add your Google Sheet details first.");

    const accounts = await BankAccountModel.find({ user: session.userId }).lean();
    const confirmedBalances: ConfirmedBalanceItem[] = Array.isArray(body.confirmedBalances)
      ? body.confirmedBalances
      : [];

    const adjustments: Array<{
      id: string;
      bankName: string;
      previousBalance: number;
      newBalance: number;
      difference: number;
      reason: string;
    }> = [];

    const now = new Date();

    for (const account of accounts) {
      const accountId = String(account._id);
      const entry = confirmedBalances.find((item) => String(item.id) === accountId);
      if (!entry) {
        throw new Error(`Missing confirmed balance for ${account.bankName}.`);
      }

      const confirmedBalance = Number(entry.balance);
      if (!Number.isFinite(confirmedBalance)) {
        throw new Error(`Invalid balance entered for ${account.bankName}.`);
      }

      const difference = Math.round((confirmedBalance - account.currentBalance) * 100) / 100;
      if (Math.abs(difference) > 0.01) {
        const absDiff = Math.abs(difference);
        const autoReason =
          difference < 0
            ? `Auto balance reconciliation during sync: ₹${absDiff.toFixed(2)} less in ${account.bankName} (unrecorded expense/deduction)`
            : `Auto balance reconciliation during sync: ₹${absDiff.toFixed(2)} extra in ${account.bankName} (unrecorded credit/interest)`;
        const reason =
          typeof entry.reason === "string" && entry.reason.trim() ? entry.reason.trim() : autoReason;

        if (difference < 0) {
          const expense = await ExpenseModel.create({
            user: session.userId,
            amount: absDiff,
            category: "Other",
            source: "Bank Reconciliation",
            description: reason,
            note: reason,
            date: now,
            paymentMode: "Bank Transfer",
            bankAccount: account._id,
          });

          await BankTransactionModel.recordTransaction({
            user: session.userId,
            bankAccount: account._id,
            type: "Debit",
            amount: absDiff,
            description: reason,
            date: now,
            source: "Expense",
            refId: expense._id,
          });
        } else {
          const income = await IncomeModel.create({
            user: session.userId,
            amount: absDiff,
            category: "Other",
            source: "Bank Reconciliation",
            note: reason,
            date: now,
            paymentMode: "Bank Transfer",
            bankAccount: account._id,
          });

          await BankTransactionModel.recordTransaction({
            user: session.userId,
            bankAccount: account._id,
            type: "Credit",
            amount: absDiff,
            description: reason,
            date: now,
            source: "Income",
            refId: income._id,
          });
        }

        adjustments.push({
          id: accountId,
          bankName: account.bankName,
          previousBalance: account.currentBalance,
          newBalance: confirmedBalance,
          difference,
          reason,
        });
      }
    }

    integration.lastSyncStatus = "pending";
    await integration.save();

    const result = await syncDataToGoogleSheets(session.userId, integration);

    return NextResponse.json({
      success: true,
      appended: result.appended,
      adjustments,
      spreadsheetName: result.spreadsheetName,
      lastSyncedAt: integration.lastSyncedAt,
      nextSyncAt: integration.nextSyncAt,
    });
  } catch (error) {
    await connect();
    const session = await requireAuth().catch(() => null);
    if (session && typeof session.userId === "string") {
      await GoogleSheetsSyncModel.findOneAndUpdate(
        { user: session.userId },
        {
          lastSyncStatus: "failed",
          lastSyncError: error instanceof Error ? error.message : "Sync failed.",
        }
      );
    }

    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Google Sheets sync failed." },
      { status: 400 }
    );
  }
}
