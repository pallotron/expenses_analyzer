import type { CategoryItem, PayrollFlow, SummaryResponse } from "../lib/types";

/** What the money is: neutral is gross pay and what goes before the bank; income is yours, in or kept. */
export type FlowTone = "neutral" | "income" | "essential" | "discretionary";

/** Where a step's amount can be looked up. */
export type FlowTarget =
  | { page: "payslips" }
  | { page: "transactions"; type: "income" | "expense"; category?: string; budget?: "essential" | "discretionary" };

export interface FlowNode {
  id: string;
  name: string;
  cents: number;
  tone: FlowTone;
  target?: FlowTarget;
}

/** `source` and `target` index `nodes`, as Recharts wants them. */
export interface FlowLink { source: number; target: number; value: number; tone: FlowTone }

export interface Flow {
  nodes: FlowNode[];
  links: FlowLink[];
  /** The same figures for the list: what goes into or out of each step. */
  groups: { title: string; items: FlowNode[] }[];
}

/** Categories below this share of all income, or all spending, are folded together, or their labels would not fit. */
const FOLD_BELOW = 0.015;

/** Fold the nodes below the share into one, when there are at least two. */
function fold(nodes: FlowNode[], total: number, as: { id: string; noun: string; tone: FlowTone }): FlowNode[] {
  const small = nodes.filter((n) => n.cents < total * FOLD_BELOW);
  if (small.length < 2) return nodes;
  return [...nodes.filter((n) => !small.includes(n)), {
    id: as.id, name: `${small.length} smaller ${as.noun}`, tone: as.tone, cents: small.reduce((a, n) => a + n.cents, 0),
  }];
}

const PAYSLIPS: FlowTarget = { page: "payslips" };

/** Income less the pay the payslips explain. */
function otherIncome(items: CategoryItem[], payroll: PayrollFlow | null, total: number): FlowNode[] {
  const nodes = items.flatMap((c) => {
    const isPay = payroll !== null && payroll.landedCents > 0 && c.category === payroll.payCategory;
    const cents = c.amountCents - (isPay ? payroll.landedCents : 0);
    if (cents <= 0) return [];
    return [{
      id: `in:${c.category}`, name: isPay ? `${c.category} (other)` : c.category, cents, tone: "income" as const,
      target: { page: "transactions" as const, type: "income" as const, category: c.category },
    }];
  });
  return fold(nodes, total, { id: "in:other", noun: "sources", tone: "income" });
}

function spending(items: CategoryItem[], kind: "essential" | "discretionary", total: number): FlowNode[] {
  // The API's rule: anything not essential counts as discretionary.
  const mine = items.filter((c) => (c.spendingType === "essential") === (kind === "essential") && c.amountCents > 0);
  const nodes = mine.map((c): FlowNode => ({
    id: `out:${c.category}`, name: c.category, cents: c.amountCents, tone: kind,
    target: { page: "transactions", type: "expense", category: c.category, budget: kind },
  }));
  return fold(nodes, total, { id: `other:${kind}`, noun: "categories", tone: kind });
}

/**
 * Gross pay → take-home → bank income → spending → categories. Without paid
 * payslips it starts at the bank. Null when nothing came in or went out.
 */
export function buildFlow(data: Pick<SummaryResponse, "cashFlow" | "expenseCategories" | "incomeCategories" | "payroll">): Flow | null {
  const { incomeCents, expensesCents } = data.cashFlow;
  if (incomeCents <= 0 && expensesCents <= 0) return null;
  const nodes: FlowNode[] = [];
  const links: FlowLink[] = [];
  const groups: Flow["groups"] = [];
  const add = (n: FlowNode) => nodes.push(n) - 1;
  const into = (items: FlowNode[], target: number) =>
    items.forEach((n) => links.push({ source: add(n), target, value: n.cents, tone: n.tone }));
  const outOf = (source: number, items: FlowNode[]) =>
    items.forEach((n) => links.push({ source, target: add(n), value: n.cents, tone: n.tone }));
  const present = (items: FlowNode[]) => items.filter((n) => n.cents > 0);

  const p = data.payroll && data.payroll.landedCents > 0 ? data.payroll : null;
  let takeHome: number | null = null;
  if (p) {
    const paidIn = present([
      { id: "gross", name: "Gross pay", cents: p.grossCents, tone: "neutral", target: PAYSLIPS },
      { id: "pensionEr", name: "Employer pension", cents: p.pensionErCents, tone: "neutral", target: PAYSLIPS },
      { id: "adjustments", name: "Shares and adjustments", cents: p.adjustmentsCents, tone: "neutral", target: PAYSLIPS },
    ]);
    const takenOut = present([
      { id: "tax", name: "Payroll taxes", cents: p.taxCents, tone: "neutral", target: PAYSLIPS },
      { id: "pension", name: "Pension", cents: p.pensionCents, tone: "income", target: PAYSLIPS },
      { id: "deductions", name: "Other deductions", cents: p.deductionsCents, tone: "neutral", target: PAYSLIPS },
    ]);
    const net: FlowNode = { id: "net", name: "Take-home pay", cents: p.netCents, tone: "income", target: PAYSLIPS };
    const pay = add({ id: "pay", name: "Total pay", cents: paidIn.reduce((a, n) => a + n.cents, 0), tone: "neutral", target: PAYSLIPS });
    into(paidIn, pay);
    // Take-home first, so that it runs along the top to the bank.
    takeHome = add(net);
    links.push({ source: pay, target: takeHome, value: p.netCents, tone: "income" });
    outOf(pay, takenOut);
    groups.push({ title: "Total pay", items: paidIn }, { title: "Where the pay goes", items: [net, ...takenOut] });
  }

  const saved = incomeCents - expensesCents;
  const bankIn: FlowNode[] = present([
    ...otherIncome(data.incomeCategories, p, incomeCents),
    { id: "savings", name: "From savings", cents: -saved, tone: "neutral" },
  ]);
  const bank = add({
    id: "bank", name: "Into the bank", cents: Math.max(incomeCents, expensesCents), tone: "income",
    target: { page: "transactions", type: "income" },
  });
  if (p && takeHome !== null) {
    links.push({ source: takeHome, target: bank, value: p.landedCents, tone: "income" });
    outOf(takeHome, present([{ id: "notLanded", name: "Other accounts", cents: p.netCents - p.landedCents, tone: "neutral" }]));
    groups.push({
      title: "Into the bank",
      items: [{ id: "landed", name: "Take-home pay", cents: p.landedCents, tone: "income", target: PAYSLIPS }, ...bankIn],
    });
  } else {
    groups.push({ title: "Into the bank", items: bankIn });
  }
  into(bankIn, bank);

  for (const kind of ["essential", "discretionary"] as const) {
    const items = spending(data.expenseCategories, kind, expensesCents);
    const cents = items.reduce((a, n) => a + n.cents, 0);
    if (cents === 0) continue;
    const name = kind === "essential" ? "Essential" : "Discretionary";
    const hub = add({ id: kind, name, cents, tone: kind, target: { page: "transactions", type: "expense", budget: kind } });
    links.push({ source: bank, target: hub, value: cents, tone: kind });
    outOf(hub, items);
    groups.push({ title: name, items });
  }
  const left = present([{ id: "left", name: "Saved", cents: saved, tone: "income" }]);
  outOf(bank, left);
  if (left.length) groups.push({ title: "Saved", items: left });
  return { nodes, links, groups };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const listed = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** Whose pay the payslip stage counts, and over which months. */
export function payScope(payroll: PayrollFlow | null): string | null {
  return payroll && payroll.people.length > 0 ? `Pay: ${listed(payroll.people)}, ${payroll.coverageLabel}` : null;
}

/** What the payslip stage leaves out, in words. */
export function flowNotes(payroll: PayrollFlow | null): string[] {
  if (!payroll) return [];
  const notes: string[] = [];
  if (payroll.unpaidMonths.length) {
    notes.push(`${listed(payroll.unpaidMonths.map((m) => MONTHS[m - 1]))}: payslips left out, because the pay is not in the bank data yet.`);
  }
  const byPerson = new Map<string, string[]>();
  for (const { person, month } of payroll.missing) byPerson.set(person, [...(byPerson.get(person) ?? []), MONTHS[month - 1]]);
  for (const [person, months] of byPerson) {
    notes.push(`No payslip for ${person} in ${listed(months)}: only the take-home pay is counted.`);
  }
  return notes;
}
