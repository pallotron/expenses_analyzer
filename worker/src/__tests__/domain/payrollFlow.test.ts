import { describe, expect, it } from "vitest";

import { payrollFlow, type FlowPayslip } from "../../domain/payrollFlow";

/** Gross 1000: tax 200, pension 100 (+50 employer), so 700 net unless told otherwise. */
const slip = (person: string, month: string, over: Partial<FlowPayslip> = {}): FlowPayslip => ({
  person, month, grossCents: 1000, taxTotalCents: 200, pensionEeCents: 80, avcCents: 20, pensionErCents: 50, netCents: 700, ...over,
});
const bank = (pay: Record<string, number>, other: Record<string, number> = {}) => [
  ...Object.entries(pay).map(([month, amountCents]) => ({ month, category: "Salary", amountCents })),
  ...Object.entries(other).map(([month, amountCents]) => ({ month, category: "Refunds", amountCents })),
];

/** What goes in must come out, or the chart lies. */
function expectBalanced(f: NonNullable<ReturnType<typeof payrollFlow>>) {
  expect(f.grossCents + f.pensionErCents + f.adjustmentsCents)
    .toBe(f.taxCents + f.pensionCents + f.deductionsCents + f.netCents);
}

describe("payrollFlow", () => {
  it("is null without payslips in the year", () => {
    expect(payrollFlow([], bank({ "2026-01": 700 }), 2026, null)).toBeNull();
    expect(payrollFlow([slip("A", "2025-12")], bank({ "2025-12": 700 }), 2026, null)).toBeNull();
  });

  it("adds up a year's payslips, and finds the pay in the largest income category", () => {
    const f = payrollFlow([slip("A", "2026-01"), slip("B", "2026-01"), slip("A", "2026-02")],
      bank({ "2026-01": 1400, "2026-02": 700 }, { "2026-01": 90 }), 2026, null)!;
    expect(f).toEqual({
      grossCents: 3000, pensionErCents: 150, adjustmentsCents: 0, taxCents: 600, pensionCents: 450,
      deductionsCents: 0, netCents: 2100, landedCents: 2100, payCategory: "Salary",
      people: ["A", "B"], months: [1, 2], coverageLabel: "Jan–Feb", unpaidMonths: [], missing: [],
    });
    expectBalanced(f);
  });

  it("follows the month view", () => {
    const f = payrollFlow([slip("A", "2026-01"), slip("A", "2026-02")], bank({ "2026-01": 700, "2026-02": 700 }), 2026, 2)!;
    expect(f).toMatchObject({ grossCents: 1000, months: [2] });
  });

  it("shows other deductions, and what a share vest's tax was paid with", () => {
    const deducted = payrollFlow([slip("A", "2026-01", { netCents: 650 })], bank({ "2026-01": 650 }), 2026, null)!;
    expect(deducted).toMatchObject({ deductionsCents: 50, adjustmentsCents: 0 });
    expectBalanced(deducted);
    // Tax above the cash gross: the shares that covered it are not in the gross.
    const vest = payrollFlow([slip("A", "2026-01", { taxTotalCents: 5200 })], bank({ "2026-01": 700 }), 2026, null)!;
    expect(vest).toMatchObject({ deductionsCents: 0, adjustmentsCents: 5000, taxCents: 5200 });
    expectBalanced(vest);
  });

  it("treats a month's tax refund as money in", () => {
    const f = payrollFlow([slip("A", "2026-01", { taxTotalCents: -30, netCents: 930 })], bank({ "2026-01": 930 }), 2026, null)!;
    expect(f).toMatchObject({ taxCents: 0, adjustmentsCents: 30 });
    expectBalanced(f);
  });

  it("counts pay that reached the bank the month after its payslip", () => {
    const f = payrollFlow([slip("A", "2026-01"), slip("A", "2026-02")], bank({ "2026-01": 500, "2026-02": 900 }), 2026, null)!;
    expect(f.landedCents).toBe(1400);
  });

  it("does not take the next month's pay for the one before", () => {
    const f = payrollFlow([slip("A", "2026-01"), slip("A", "2026-02")], bank({ "2026-01": 500, "2026-02": 700 }), 2026, null)!;
    expect(f).toMatchObject({ netCents: 1400, landedCents: 1200 });
  });

  it("leaves out a month whose pay is not in the bank yet", () => {
    const f = payrollFlow([slip("A", "2026-01"), slip("A", "2026-02")], bank({ "2026-01": 700, "2026-02": 20 }), 2026, null)!;
    expect(f).toMatchObject({ grossCents: 1000, landedCents: 700, months: [1], unpaidMonths: [2] });
    expect(payrollFlow([slip("A", "2026-02")], bank({}, { "2026-02": 5 }), 2026, 2))
      .toMatchObject({ grossCents: 0, landedCents: 0, people: [], months: [], coverageLabel: "", unpaidMonths: [2] });
  });

  it("names a payslip missing between two others, not before the first or after the last", () => {
    const slips = [slip("A", "2026-01"), slip("A", "2026-02"), slip("A", "2026-03"), slip("A", "2026-04"), slip("B", "2026-01"), slip("B", "2026-03")];
    const rows = bank({ "2026-01": 1400, "2026-02": 1400, "2026-03": 1400, "2026-04": 1400 });
    expect(payrollFlow(slips, rows, 2026, null)!.missing).toEqual([{ person: "B", month: 2 }]);
    expect(payrollFlow(slips, rows, 2026, 2)!.missing).toEqual([{ person: "B", month: 2 }]);
    expect(payrollFlow(slips, rows, 2026, 3)!.missing).toEqual([]);
  });
});
