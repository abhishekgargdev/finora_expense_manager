import type { sheets_v4 } from "googleapis";

export interface ExpenseSheetRuleConfig {
  priority: number;
  category: string;
  formula: string;
  backgroundColor: string;
  bold: boolean;
}

export const EXPENSE_SHEET_RULES: ExpenseSheetRuleConfig[] = [
  {
    priority: 1,
    category: "Investment",
    formula: '=AND(ISNUMBER($A2),$A2>=5000,$C2="Investment")',
    backgroundColor: "#C6E5CC",
    bold: false,
  },
  {
    priority: 2,
    category: "Investment",
    formula: '=AND(ISNUMBER($A2),$A2>1000,$C2="Investment")',
    backgroundColor: "#E2F2E5",
    bold: false,
  },
  {
    priority: 3,
    category: "Family",
    formula: '=AND(ISNUMBER($A2),$A2>=5000,$C2="Family")',
    backgroundColor: "#E2CCF4",
    bold: false,
  },
  {
    priority: 4,
    category: "Family",
    formula: '=AND(ISNUMBER($A2),$A2>1000,$C2="Family")',
    backgroundColor: "#F2E5F9",
    bold: false,
  },
  {
    priority: 5,
    category: "Rent & Housing",
    formula: '=AND(ISNUMBER($A2),$A2>=5000,$C2="Rent & Housing")',
    backgroundColor: "#CCDDF9",
    bold: false,
  },
  {
    priority: 6,
    category: "Rent & Housing",
    formula: '=AND(ISNUMBER($A2),$A2>1000,$C2="Rent & Housing")',
    backgroundColor: "#E5EFFC",
    bold: false,
  },
  {
    priority: 7,
    category: "Bills & Utilities",
    formula: '=AND(ISNUMBER($A2),$A2>=5000,$C2="Bills & Utilities")',
    backgroundColor: "#FCE0B2",
    bold: false,
  },
  {
    priority: 8,
    category: "Bills & Utilities",
    formula: '=AND(ISNUMBER($A2),$A2>1000,$C2="Bills & Utilities")',
    backgroundColor: "#FFF2D8",
    bold: false,
  },
  {
    priority: 9,
    category: "Travel & Transport",
    formula: '=AND(ISNUMBER($A2),$A2>=5000,$C2="Travel & Transport")',
    backgroundColor: "#B2E0E0",
    bold: false,
  },
  {
    priority: 10,
    category: "Travel & Transport",
    formula: '=AND(ISNUMBER($A2),$A2>1000,$C2="Travel & Transport")',
    backgroundColor: "#DBEFEF",
    bold: false,
  },
  {
    priority: 11,
    category: "Food & Dining / Entertainment & OTT",
    formula: '=AND(ISNUMBER($A2),$A2>=5000,OR($C2="Food & Dining",$C2="Entertainment & OTT"))',
    backgroundColor: "#F9CCCC",
    bold: false,
  },
  {
    priority: 12,
    category: "Food & Dining / Entertainment & OTT",
    formula: '=AND(ISNUMBER($A2),$A2>1000,OR($C2="Food & Dining",$C2="Entertainment & OTT"))',
    backgroundColor: "#FCE8E8",
    bold: false,
  },
  {
    priority: 13,
    category: "Fallback",
    formula: "=AND(ISNUMBER($A2),$A2>=5000)",
    backgroundColor: "#F2E0C6",
    bold: false,
  },
  {
    priority: 14,
    category: "Fallback",
    formula: "=AND(ISNUMBER($A2),$A2>1000)",
    backgroundColor: "#F9F2E5",
    bold: false,
  },
];

export const OTHER_SHEET_RULE_CONFIG = {
  conditionType: "NUMBER_GREATER" as const,
  threshold: 1000,
  backgroundColor: "#FFF2CC",
  bold: true,
  targets: {
    Income: { startColumnIndex: 0, endColumnIndex: 1 },
    Lending: { startColumnIndex: 2, endColumnIndex: 4 },
    Investments: { startColumnIndex: 2, endColumnIndex: 4 },
    "Bank Accounts": { startColumnIndex: 4, endColumnIndex: 6 },
  },
};

export function hexToSheetsRgb(hex: string): sheets_v4.Schema$Color {
  const normalized = hex.replace("#", "").trim();
  const r = parseInt(normalized.slice(0, 2), 16) / 255;
  const g = parseInt(normalized.slice(2, 4), 16) / 255;
  const b = parseInt(normalized.slice(4, 6), 16) / 255;
  return { red: r, green: g, blue: b };
}

export function isMonthlyExpenseSheetName(sheetName: string): boolean {
  return sheetName.startsWith("Expenses ");
}

/**
 * Builds Google Sheets batchUpdate requests to configure grid properties (freeze row 1, auto-size columns)
 * and conditional formatting rules whenever a new sheet is added.
 */
export function buildNewSheetSetupRequests(params: {
  sheetId: number;
  sheetName: string;
  rowCount: number;
  columnCount: number;
}): sheets_v4.Schema$Request[] {
  const { sheetId, sheetName, rowCount, columnCount } = params;
  const endRowIndex = Math.max(rowCount, 2);
  const requests: sheets_v4.Schema$Request[] = [];

  if (isMonthlyExpenseSheetName(sheetName)) {
    // Freeze Row 1
    requests.push({
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: { frozenRowCount: 1 },
        },
        fields: "gridProperties.frozenRowCount",
      },
    });

    // Auto-size columns A:F
    requests.push({
      autoResizeDimensions: {
        dimensions: {
          sheetId,
          dimension: "COLUMNS",
          startIndex: 0,
          endIndex: 6,
        },
      },
    });

    // Apply rules in exact priority order from 1 to 14 (top to bottom)
    const sortedRules = [...EXPENSE_SHEET_RULES].sort((a, b) => a.priority - b.priority);
    sortedRules.forEach((rule, index) => {
      const format: sheets_v4.Schema$CellFormat = {
        backgroundColor: hexToSheetsRgb(rule.backgroundColor),
      };
      if (rule.bold) {
        format.textFormat = { bold: true };
      }

      requests.push({
        addConditionalFormatRule: {
          index,
          rule: {
            ranges: [
              {
                sheetId,
                startRowIndex: 1,
                endRowIndex,
                startColumnIndex: 0,
                endColumnIndex: 6,
              },
            ],
            booleanRule: {
              condition: {
                type: "CUSTOM_FORMULA",
                values: [{ userEnteredValue: rule.formula }],
              },
              format,
            },
          },
        },
      });
    });

    return requests;
  }

  const otherTarget =
    OTHER_SHEET_RULE_CONFIG.targets[sheetName as keyof typeof OTHER_SHEET_RULE_CONFIG.targets];
  if (otherTarget) {
    // Freeze Row 1 and auto-size columns for consistency
    requests.push({
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: { frozenRowCount: 1 },
        },
        fields: "gridProperties.frozenRowCount",
      },
    });

    requests.push({
      autoResizeDimensions: {
        dimensions: {
          sheetId,
          dimension: "COLUMNS",
          startIndex: 0,
          endIndex: Math.max(columnCount, otherTarget.endColumnIndex),
        },
      },
    });

    requests.push({
      addConditionalFormatRule: {
        index: 0,
        rule: {
          ranges: [
            {
              sheetId,
              startRowIndex: 1,
              endRowIndex,
              startColumnIndex: otherTarget.startColumnIndex,
              endColumnIndex: otherTarget.endColumnIndex,
            },
          ],
          booleanRule: {
            condition: {
              type: OTHER_SHEET_RULE_CONFIG.conditionType,
              values: [{ userEnteredValue: String(OTHER_SHEET_RULE_CONFIG.threshold) }],
            },
            format: {
              backgroundColor: hexToSheetsRgb(OTHER_SHEET_RULE_CONFIG.backgroundColor),
              textFormat: { bold: OTHER_SHEET_RULE_CONFIG.bold },
            },
          },
        },
      },
    });
  }

  return requests;
}
