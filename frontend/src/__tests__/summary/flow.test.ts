import { describe, expect, it } from "vitest";

import type { PayrollFlow } from "../../lib/types";
import { buildFlow, flowNotes, payScope, type Flow } from "../../summary/flow";
import { summary } from "./fixtures";

const payroll = (over: Partial<PayrollFlow> = {}): PayrollFlow => ({
  grossCents: 10_000, pensionErCents: 500, adjustmentsCents: 0, taxCents: 2_500, pensionCents: 1_500, deductionsCents: 300,
  netCents: 6_200, landedCents: 6_200, payCategory: "Salary", people: ["A"], months: [1], coverageLabel: "Jan", unpaidMonths: [], missing: [], ...over,
});
const data = (over: Parameters<typeof summary>[0] = {}) => summary({
  cashFlow: { incomeCents: 7_000, expensesCents: 5_000 },
  incomeCategories: [
    { category: "Salary", spendingType: null, amountCents: 6_200 },
    { category: "Refunds", spendingType: null, amountCents: 800 },
  ],
  expenseCategories: [
    { category: "Groceries", spendingType: "essential", amountCents: 3_000 },
    { category: "Travel", spendingType: "discretionary", amountCents: 1_880 },
    { category: "Gifts", spendingType: "discretionary", amountCents: 70 },
    { category: "Snacks", spendingType: "discretionary", amountCents: 50 },
  ],
  payroll: payroll(),
  ...over,
});
const cents = (f: Flow, name: string) => f.nodes.find((n) => n.name === name)?.cents;

/** Every step's bands add up to its amount, on each side that has any. */
function expectBalanced(f: Flow) {
  f.nodes.forEach((n, i) => {
    const into = f.links.filter((l) => l.target === i);
    const out = f.links.filter((l) => l.source === i);
    const total = (ls: typeof into) => ls.reduce((a, l) => a + l.value, 0);
    if (into.length) expect(total(into), `into ${n.name}`).toBe(n.cents);
    if (out.length) expect(total(out), `out of ${n.name}`).toBe(n.cents);
  });
}

describe("buildFlow", () => {
  it("runs from gross pay to the categories, and balances", () => {
    const f = buildFlow(data())!;
    expectBalanced(f);
    expect(cents(f, "Total pay")).toBe(10_500);
    expect(cents(f, "Take-home pay")).toBe(6_200);
    expect(cents(f, "Refunds")).toBe(800);
    expect(cents(f, "Saved")).toBe(2_000);
    // The pay is the take-home band, not a second income.
    expect(f.nodes.some((n) => n.name.startsWith("Salary"))).toBe(false);
  });

  it("starts at the bank without payslips, or when none was paid", () => {
    for (const p of [null, payroll({ grossCents: 0, netCents: 0, landedCents: 0, months: [], unpaidMonths: [2] })]) {
      const f = buildFlow(data({ payroll: p }))!;
      expectBalanced(f);
      expect(cents(f, "Total pay")).toBeUndefined();
      expect(cents(f, "Salary")).toBe(6_200);
    }
  });

  it("keeps pay no payslip explains, and pay that did not reach these accounts", () => {
    const f = buildFlow(data({ payroll: payroll({ landedCents: 6_000 }) }))!;
    expectBalanced(f);
    expect(cents(f, "Salary (other)")).toBe(200);
    expect(cents(f, "Other accounts")).toBe(200);
  });

  it("draws on savings when more went out than came in", () => {
    const f = buildFlow(data({
      cashFlow: { incomeCents: 7_000, expensesCents: 9_000 },
      expenseCategories: [{ category: "Travel", spendingType: null, amountCents: 9_000 }],
    }))!;
    expectBalanced(f);
    expect(cents(f, "From savings")).toBe(2_000);
    expect(cents(f, "Discretionary")).toBe(9_000);
    expect(cents(f, "Saved")).toBeUndefined();
  });

  it("folds small categories together, but not a single one", () => {
    const f = buildFlow(data())!;
    expect(cents(f, "2 smaller categories")).toBe(120);
    expect(cents(f, "Gifts")).toBeUndefined();
    const one = buildFlow(data({
      cashFlow: { incomeCents: 7_000, expensesCents: 5_000 },
      expenseCategories: [
        { category: "Groceries", spendingType: "essential", amountCents: 4_950 },
        { category: "Snacks", spendingType: "discretionary", amountCents: 50 },
      ],
    }))!;
    expect(cents(one, "Snacks")).toBe(50);
  });

  it("folds small income sources too", () => {
    const f = buildFlow(data({
      incomeCategories: [
        { category: "Salary", spendingType: null, amountCents: 6_200 },
        { category: "Refunds", spendingType: null, amountCents: 700 },
        { category: "Sales", spendingType: null, amountCents: 60 },
        { category: "Interest", spendingType: null, amountCents: 40 },
      ],
    }))!;
    expectBalanced(f);
    expect(cents(f, "2 smaller sources")).toBe(100);
    expect(cents(f, "Refunds")).toBe(700);
  });

  it("is null when nothing moved", () => {
    expect(buildFlow(data({ cashFlow: { incomeCents: 0, expensesCents: 0 }, incomeCategories: [], expenseCategories: [], payroll: null }))).toBeNull();
  });
});

describe("flowNotes", () => {
  it("names what is left out", () => {
    expect(flowNotes(null)).toEqual([]);
    expect(flowNotes(payroll())).toEqual([]);
    expect(flowNotes(payroll({ unpaidMonths: [12], missing: [{ person: "Sam", month: 2 }, { person: "Sam", month: 5 }] }))).toEqual([
      "December: payslips left out, because the pay is not in the bank data yet.",
      "No payslip for Sam in February and May: only the take-home pay is counted.",
    ]);
  });
});

describe("payScope", () => {
  it("names whose pay is counted, and when", () => {
    expect(payScope(payroll({ people: ["A", "B"], coverageLabel: "Jan–Nov" }))).toBe("Pay: A and B, Jan–Nov");
  });

  it("is empty when no payslip is counted", () => {
    expect(payScope(null)).toBeNull();
    expect(payScope(payroll({ people: [], coverageLabel: "" }))).toBeNull();
  });
});
