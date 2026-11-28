import { NextRequest, NextResponse } from "next/server";
import connect from "@/lib/db";
import InvestmentModel from "@/models/Investment";
import { getSession } from "@/lib/auth";
import { generateContent, extractJsonObject } from "@/lib/gemini";
import { serializeInvestment } from "@/lib/investments-api";

const VALUATION_SYSTEM_PROMPT = `You are a professional Financial & Investment Analyst AI.
Your task is to analyze an investment (Market-Linked like Mutual Funds/Stocks/Gold/Crypto or Fixed-Tenure like FD/RD/PPF/NPS/Bonds) based on its asset name, category/type, purchase/start date, amount invested, current value (if provided), and tenure/rate details (if fixed-tenure).

You MUST respond strictly with a valid JSON object matching this exact TypeScript interface structure:
{
  "estimatedCurrentValue": number,
  "estimatedReturnPercentage": number,
  "estimatedGain": number,
  "recommendation": "CONTINUE" | "STOP" | "MONITOR",
  "recommendationLabel": string,
  "confidence": "High" | "Medium" | "Low",
  "summary": string,
  "detailedAnalysis": string
}

Guidelines for Valuation & Recommendation:
1. **Current Valuation**: Estimate realistic current value (in ₹) using typical historical market CAGR, category benchmarks, and sector performance (or accrued compound/simple interest for Fixed-Tenure assets) over the given holding period (or 1 year if date unavailable).
2. **Profit / Loss Gain & Return %**: Calculate estimatedGain = estimatedCurrentValue - amountInvested, and return % = ((estimatedCurrentValue - amountInvested) / amountInvested) * 100.
3. **Recommendation Criteria**:
   - "CONTINUE": Strong fundamental funds, low/mid-cost index funds, solid fixed-rate instruments, high-growth equity with solid upside. Label: "Continue Investment (Hold / SIP)".
   - "STOP": Persistent laggards, highly speculative/decaying assets, high expense ratio traps, or poor-yield lock-ins where switching makes sense. Label: "Consider Stopping / Exiting".
   - "MONITOR": Highly volatile assets (e.g. crypto, sectoral funds) needing close tracking. Label: "Monitor Closely".
4. **Summary & Rationale**: Provide concise 1-2 sentence summary clearly stating the profit/loss gain and clean markdown analysis with clear bullet points.
5. Return ONLY raw valid JSON (no markdown block formatting if possible).`;

export async function POST(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session || typeof session.userId !== "string") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.userId;

    const body = await request.json();
    const investmentId = typeof body.investmentId === "string" ? body.investmentId.trim() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const type = typeof body.type === "string" ? body.type.trim() : "Mutual Fund";
    const category = typeof body.category === "string" ? body.category.trim() : "Market-Linked";
    const amountInvested = Number(body.amountInvested);
    const currentValueInput = body.currentValue !== undefined ? Number(body.currentValue) : undefined;
    const interestRate = body.interestRate !== undefined ? Number(body.interestRate) : undefined;
    const tenure = typeof body.tenure === "string" ? body.tenure.trim() : "";
    const dateStr = typeof body.date === "string" ? body.date : "";
    const note = typeof body.note === "string" ? body.note.trim() : "";
    const applyValuation = body.applyValuation === true;

    if (!name) {
      return NextResponse.json({ error: "Asset/Fund Name is required for AI analysis." }, { status: 400 });
    }
    if (!Number.isFinite(amountInvested) || amountInvested < 0) {
      return NextResponse.json({ error: "A valid investment amount is required." }, { status: 400 });
    }

    const recordedGain =
      currentValueInput !== undefined && Number.isFinite(currentValueInput)
        ? currentValueInput - amountInvested
        : undefined;

    const userPrompt = `Analyze, calculate profit/loss gain, and value the following investment:
- Asset / Fund Name: "${name}"
- Category: "${category}"
- Asset Type: "${type}"
- Amount Invested: ₹${amountInvested.toLocaleString()}
${currentValueInput !== undefined && Number.isFinite(currentValueInput) ? `- Recorded Current Value: ₹${currentValueInput.toLocaleString()} (Current P&L: ₹${(recordedGain ?? 0).toLocaleString()})` : ""}
${interestRate !== undefined && Number.isFinite(interestRate) ? `- Interest Rate: ${interestRate}% p.a.` : ""}
${tenure ? `- Tenure: ${tenure}` : ""}
- Purchase / Start Date: ${dateStr ? dateStr.slice(0, 10) : "Not specified (assume ~1 year holding)"}
${note ? `- Additional User Notes: "${note}"` : ""}

Estimate current value, exact profit/loss gain (in ₹), return %, and recommend whether to CONTINUE, STOP, or MONITOR this holding. Return raw valid JSON.`;

    const rawResult = await generateContent(userPrompt, {
      systemPrompt: VALUATION_SYSTEM_PROMPT,
      temperature: 0.2,
      maxTokens: 2048,
      jsonMode: true,
    });

    const parsedValuation = extractJsonObject(rawResult);

    // Sanitize numeric outputs
    const estimatedCurrentValue = Math.round(Number(parsedValuation.estimatedCurrentValue) || currentValueInput || amountInvested);
    const estimatedGain = Math.round((estimatedCurrentValue - amountInvested) * 100) / 100;
    const estimatedReturnPercentage =
      amountInvested > 0
        ? Number(((estimatedGain / amountInvested) * 100).toFixed(2))
        : Number(Number(parsedValuation.estimatedReturnPercentage || 0).toFixed(2));
    const profitLossStatus: "Profit" | "Loss" | "Break-Even" =
      estimatedGain > 0 ? "Profit" : estimatedGain < 0 ? "Loss" : "Break-Even";

    const rec = ["CONTINUE", "STOP", "MONITOR"].includes(parsedValuation.recommendation)
      ? parsedValuation.recommendation
      : "CONTINUE";

    const checkedAt = new Date();
    const valuation = {
      estimatedCurrentValue,
      estimatedReturnPercentage,
      estimatedGain,
      profitLoss: estimatedGain,
      profitLossStatus,
      recommendation: rec as "CONTINUE" | "STOP" | "MONITOR",
      recommendationLabel:
        parsedValuation.recommendationLabel ||
        (rec === "CONTINUE"
          ? "Continue Investment (Hold / SIP)"
          : rec === "STOP"
          ? "Consider Stopping / Exiting"
          : "Monitor Closely"),
      confidence: parsedValuation.confidence || "Medium",
      summary:
        parsedValuation.summary ||
        `Estimated value of ₹${estimatedCurrentValue.toLocaleString()} (${estimatedGain >= 0 ? "+" : ""}₹${estimatedGain.toLocaleString()}, ${estimatedReturnPercentage}%) based on benchmarks.`,
      detailedAnalysis:
        parsedValuation.detailedAnalysis || "Market evaluation based on fund performance and category benchmarks.",
      checkedAt: checkedAt.toISOString(),
    };

    let updatedInvestment = null;
    if (investmentId) {
      await connect();
      const doc = await InvestmentModel.findOne({ _id: investmentId, user: userId });
      if (doc) {
        doc.aiAnalysis = {
          estimatedCurrentValue: valuation.estimatedCurrentValue,
          profitLossGain: valuation.estimatedGain,
          returnPercentage: valuation.estimatedReturnPercentage,
          recommendation: valuation.recommendation,
          recommendationLabel: valuation.recommendationLabel,
          confidence: valuation.confidence,
          summary: valuation.summary,
          detailedAnalysis: valuation.detailedAnalysis,
          checkedAt,
        };
        if (applyValuation) {
          doc.currentValue = valuation.estimatedCurrentValue;
        }
        await doc.save();
        updatedInvestment = serializeInvestment(doc);
      }
    }

    return NextResponse.json({ valuation, investment: updatedInvestment });
  } catch (error) {
    console.error("AI Valuation API Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to generate AI market valuation." },
      { status: 500 }
    );
  }
}
