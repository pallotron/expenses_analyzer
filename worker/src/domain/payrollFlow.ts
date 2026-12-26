/**
 * The payslip stage of the Summary's Flow tab: from gross pay to the take-home
 * pay that reached the bank. All money is integer cents.
 */

import type { PayrollFlow } from "../api/summary";
import { coverageLabel } from "./pensionSavings";

export interface FlowPayslip {
  person: string;
  /** "YYYY-MM". */
  month: string;
  grossCents: number;
  taxTotalCents: number;
  pensionEeCents: number;
  avcCents: number;
  pensionErCents: number;
  netCents: number;
}

export interface MonthIncome {
  /** "YYYY-MM". */
  month: string;
  category: string;
  amountCents: number;
}

const sum = <T>(xs: T[], pick: (x: T) => number) => xs.reduce((a, x) => a + pick(x), 0);

/** The category most of the year's income is in: no category is marked as pay, and pay dwarfs the rest. */
function largestCategory(income: MonthIncome[]): string | null {
  const totals = new Map<string, number>();
  for (const r of income) totals.set(r.category, (totals.get(r.category) ?? 0) + r.amountCents);
  return [...totals].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0]?.[0] ?? null;
}

/**
 * Null when the year has no payslips. `income` is the whole year's bank income
 * in scope, also for a month view, so that the pay category does not change
 * from month to month.
 *
 * A payslip's net pay is looked for in its own month, then in what the next
 * month has left over (a bonus paid a few days late). A month where less than
 * half of it is found is not paid, or not imported, yet: its payslips are left
 * out and the month is named, rather than showing pay the bank never saw.
 */
export function payrollFlow(
  payslips: FlowPayslip[], income: MonthIncome[], year: number, month: number | null,
): PayrollFlow | null {
  const slips = payslips.filter((p) => p.month.startsWith(`${year}-`));
  if (slips.length === 0) return null;
  const numberOf = (m: string) => Number(m.slice(5, 7));
  const inView = (m: number) => month === null || m === month;

  const payCategory = largestCategory(income);
  const pool = new Map<number, number>();
  for (const r of income) {
    const m = numberOf(r.month);
    if (r.category === payCategory && inView(m)) pool.set(m, (pool.get(m) ?? 0) + r.amountCents);
  }
  const take = (m: number, cents: number) => {
    const taken = Math.min(cents, pool.get(m) ?? 0);
    pool.set(m, (pool.get(m) ?? 0) - taken);
    return taken;
  };

  const months = [...new Set(slips.map((p) => numberOf(p.month)))].filter(inView).sort((a, b) => a - b);
  const net = new Map(months.map((m) => [m, sum(slips.filter((p) => numberOf(p.month) === m), (p) => p.netCents)]));
  // Every month takes its own pay before any takes from the month after it.
  const landed = new Map(months.map((m) => [m, take(m, net.get(m)!)]));
  for (const m of months) landed.set(m, landed.get(m)! + take(m + 1, net.get(m)! - landed.get(m)!));

  const paid = months.filter((m) => landed.get(m)! * 2 >= net.get(m)!);
  const counted = slips.filter((p) => paid.includes(numberOf(p.month)));

  let taxCents = 0, adjustmentsCents = 0, deductionsCents = 0;
  for (const p of counted) {
    if (p.taxTotalCents >= 0) taxCents += p.taxTotalCents;
    else adjustmentsCents -= p.taxTotalCents;
    // What the payslip's other lines took (health insurance) or gave. Shares
    // are not in the cash gross but their tax is, so a vest shows up here.
    const other = p.grossCents - p.taxTotalCents - p.pensionEeCents - p.avcCents - p.netCents;
    if (other >= 0) deductionsCents += other;
    else adjustmentsCents -= other;
  }

  const missing: PayrollFlow["missing"] = [];
  for (const person of [...new Set(slips.map((p) => p.person))].sort()) {
    const has = slips.filter((p) => p.person === person).map((p) => numberOf(p.month));
    for (let m = Math.min(...has) + 1; m < Math.max(...has); m++) {
      if (!has.includes(m) && inView(m)) missing.push({ person, month: m });
    }
  }

  return {
    grossCents: sum(counted, (p) => p.grossCents),
    pensionErCents: sum(counted, (p) => p.pensionErCents),
    adjustmentsCents,
    taxCents,
    pensionCents: sum(counted, (p) => p.pensionEeCents + p.avcCents + p.pensionErCents),
    deductionsCents,
    netCents: sum(counted, (p) => p.netCents),
    landedCents: sum(paid, (m) => landed.get(m)!),
    payCategory,
    people: [...new Set(counted.map((p) => p.person))].sort(),
    months: paid,
    coverageLabel: coverageLabel(paid),
    unpaidMonths: months.filter((m) => !paid.includes(m)),
    missing,
  };
}
