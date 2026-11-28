import { NextRequest, NextResponse } from "next/server";

import { getUserId, parseCard, serializeCard } from "@/lib/credit-cards-api";
import connect from "@/lib/db";
import CreditCardBillModel from "@/models/CreditCardBill";
import CreditCardModel from "@/models/CreditCard";
import CreditCardTransactionModel from "@/models/CreditCardTransaction";
async function getCard(id: string, userId: string) {
  const card = await CreditCardModel.findOne({ _id: id, user: userId });
  if (!card) throw new Error("Credit card not found.");
  return card;
}
async function unbilledTotal(card: { _id: unknown; user: unknown }) {
  const current = await CreditCardTransactionModel.aggregate([
    { $match: { user: card.user, creditCard: card._id, billed: false } },
    { $group: { _id: null, total: { $sum: "$amount" } } },
  ]);
  return current[0]?.total ?? 0;
}
async function outstanding(card: { _id: unknown; user: unknown }) {
  const [currentTotal, bills] = await Promise.all([
    unbilledTotal(card),
    CreditCardBillModel.aggregate([
      { $match: { user: card.user, creditCard: card._id, isPaid: false } },
      { $group: { _id: null, total: { $sum: "$totalAmount" } } },
    ]),
  ]);
  return currentTotal + (bills[0]?.total ?? 0);
}
export async function GET(_: NextRequest, context: RouteContext<"/api/credit-cards/[id]">) {
  try {
    await connect();
    const userId = await getUserId();
    const { id } = await context.params;
    const card = await getCard(id, userId);
    return NextResponse.json({ card: serializeCard(card, await outstanding(card)) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load card.";
    return NextResponse.json({ error: message }, { status: message === "Credit card not found." ? 404 : 400 });
  }
}
async function update(request: NextRequest, context: RouteContext<"/api/credit-cards/[id]">) {
  try {
    await connect();
    const userId = await getUserId();
    const { id } = await context.params;
    const card = await getCard(id, userId);
    const body = await request.json();
    Object.assign(card, parseCard(body, true));
    await card.save();

    if (body.outstanding !== undefined && body.outstanding !== null && body.outstanding !== "") {
      const targetOutstanding = Number(body.outstanding);
      if (!Number.isFinite(targetOutstanding) || targetOutstanding < 0) {
        throw new Error("Outstanding balance must be a valid non-negative number.");
      }

      const currentOutstanding = await outstanding(card);
      const diff = Math.round((targetOutstanding - currentOutstanding) * 100) / 100;

      if (Math.abs(diff) > 0.01) {
        const now = new Date();
        if (targetOutstanding === 0) {
          const unpaidBills = await CreditCardBillModel.find({
            user: card.user,
            creditCard: card._id,
            isPaid: false,
          });
          for (const bill of unpaidBills) {
            bill.isPaid = true;
            bill.paidAmount = bill.totalAmount;
            bill.paidDate = now;
            await bill.save();
          }

          const remainingUnbilled = await unbilledTotal(card);
          if (Math.abs(remainingUnbilled) > 0.01) {
            await CreditCardTransactionModel.create({
              user: card.user,
              creditCard: card._id,
              amount: -remainingUnbilled,
              description: "Balance settled",
              date: now,
              billed: false,
            });
          }
        } else {
          await CreditCardTransactionModel.create({
            user: card.user,
            creditCard: card._id,
            amount: diff,
            description: diff < 0 ? "Balance adjustment / settlement" : "Balance adjustment",
            date: now,
            billed: false,
          });
        }
      }
    }

    return NextResponse.json({ card: serializeCard(card, await outstanding(card)) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update card.";
    return NextResponse.json({ error: message }, { status: message === "Credit card not found." ? 404 : 400 });
  }
}
export async function PATCH(request: NextRequest, context: RouteContext<"/api/credit-cards/[id]">) {
  return update(request, context);
}
export async function PUT(request: NextRequest, context: RouteContext<"/api/credit-cards/[id]">) {
  return update(request, context);
}
export async function DELETE(_: NextRequest, context: RouteContext<"/api/credit-cards/[id]">) {
  try {
    await connect();
    const userId = await getUserId();
    const { id } = await context.params;
    const card = await getCard(id, userId);
    await Promise.all([
      CreditCardTransactionModel.deleteMany({ user: userId, creditCard: card._id }),
      CreditCardBillModel.deleteMany({ user: userId, creditCard: card._id }),
    ]);
    await card.deleteOne();
    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to delete card.";
    return NextResponse.json({ error: message }, { status: message === "Credit card not found." ? 404 : 400 });
  }
}
