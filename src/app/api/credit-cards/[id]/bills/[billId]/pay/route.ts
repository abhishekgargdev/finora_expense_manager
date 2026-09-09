import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/credit-cards-api";
import { serializeBill } from "@/lib/credit-card-bills";
import connect from "@/lib/db";
import BankAccountModel from "@/models/BankAccount";
import BankTransactionModel from "@/models/BankTransaction";
import CreditCardBillModel from "@/models/CreditCardBill";
export async function POST(request: NextRequest, context: RouteContext<"/api/credit-cards/[id]/bills/[billId]/pay">) {
  try {
    await connect();
    const userId = await getUserId();
    const { id, billId } = await context.params;
    const bill = await CreditCardBillModel.findOne({ _id: billId, creditCard: id, user: userId });
    if (!bill) return NextResponse.json({ error: "Bill not found." }, { status: 404 });
    if (bill.isPaid) throw new Error("This bill has already been paid.");
    const body = await request.json().catch(() => ({}));
    const bankAccount = typeof body.bankAccount === "string" ? body.bankAccount : "";
    if (!bankAccount) throw new Error("Choose the bank account used to pay this bill.");
    const payingAccount = await BankAccountModel.findOne({ _id: bankAccount, user: userId });
    if (!payingAccount) throw new Error("The selected bank account was not found.");
    const paidAmount = body.paidAmount === undefined ? bill.totalAmount : Number(body.paidAmount);
    if (!Number.isFinite(paidAmount) || paidAmount <= 0) throw new Error("Paid amount must be greater than zero.");
    if (paidAmount !== bill.totalAmount) throw new Error("Full bill payment is required. Partial payments are not supported yet.");
    if (payingAccount.currentBalance < paidAmount) throw new Error("The payment amount exceeds this account's available balance.");
    const paidDate = body.paidDate ? new Date(String(body.paidDate)) : new Date();
    if (Number.isNaN(paidDate.getTime())) throw new Error("A valid payment date is required.");
    bill.isPaid = true;
    bill.paidAmount = paidAmount;
    bill.paidDate = paidDate;
    await bill.save();
    await BankTransactionModel.recordTransaction({
      user: userId,
      bankAccount,
      type: "Debit",
      amount: paidAmount,
      description: `Credit card bill: ${bill.billingMonth}`,
      date: paidDate,
      source: "CreditCardPayment",
      refId: bill._id,
    });
    return NextResponse.json({ bill: serializeBill(bill) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to mark bill as paid." },
      { status: 400 }
    );
  }
}
