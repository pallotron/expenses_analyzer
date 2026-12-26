/**
 * The Summary screen's data for one view, assembled from the analysis queries.
 * Route handlers only parse and serialise; everything with a rule lives here
 * or below.
 */

import { asc, eq, inArray, sql } from "drizzle-orm";
import type {
  CategoryItem, MerchantItem, MonthTotals, PeriodsResponse, SpendingKind, SummaryResponse,
} from "../api/summary";
import {
  categories, payslips, sourceOwners, spendingTypeBudgets, tagExclusionPatterns, users, vLive,
} from "../db/schema";
import { atomic } from "../db/atomic";
import type { Db } from "../db/types";
import { historicalStats, isAnomaly } from "../domain/anomalies";
import { buildGrid } from "../domain/grid";
import { payrollFlow } from "../domain/payrollFlow";
import { pensionSavings } from "../domain/pensionSavings";
import { spendingPacing, spendingTrend, splitFor } from "../domain/spendingPlan";
import {
  cashFlowTotals, categoryBreakdown, categoryMonthTotalsAllTypes, hiddenTagTotal,
  merchantsInScope, netCashFlow, spendingTypeByMonth, type Scope, type TransactionType,
} from "../queries/analysis";

export interface SummaryQuery {
  year: number;
  /** 1–12, or null for the whole year. */
  month: number | null;
  /** Undefined is every source; [] is none. */
  sources?: string[];
  includeHidden: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");

export async function summaryPeriods(db: Db): Promise<PeriodsResponse> {
  const months = await db.selectDistinct({ month: vLive.month }).from(vLive).orderBy(asc(vLive.month));
  const sources = await db.selectDistinct({ source: vLive.source }).from(vLive).orderBy(asc(vLive.source));

  const byYear = new Map<number, number[]>();
  for (const { month } of months) {
    const year = Number(month.slice(0, 4));
    byYear.set(year, [...(byYear.get(year) ?? []), Number(month.slice(5, 7))]);
  }
  return {
    years: [...byYear].sort(([a], [b]) => b - a).map(([year, ms]) => ({ year, months: ms })),
    sources: sources.map((s) => s.source),
  };
}

/** get_category_spending_type: anything not essential is discretionary. Income has none. */
function kindOf(types: Map<string, SpendingKind | null>, category: string, type: TransactionType): SpendingKind | null {
  if (type === "income") return null;
  return types.get(category) === "essential" ? "essential" : "discretionary";
}

/** Average month before `month` ("YYYY-MM"), over the last twelve calendar months that have rows. */
async function averageBefore(db: Db, month: string, scope: Scope): Promise<SummaryResponse["monthAverage"]> {
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  const flows = await netCashFlow(db, "month", { ...scope, year: undefined, month: undefined });
  const prior = flows.filter((f) => index(month) - index(f.period) >= 1 && index(month) - index(f.period) <= 12);
  if (prior.length === 0) return null;
  const mean = (pick: (f: (typeof prior)[number]) => number) =>
    Math.round(prior.reduce((a, f) => a + pick(f), 0) / prior.length);
  return { incomeCents: mean((f) => f.incomeCents), expensesCents: mean((f) => f.expensesCents), months: prior.length };
}

interface Person { id: number; name: string }

/**
 * Whose payslips count: everyone when no source filter is set, else the
 * owners of the selected sources (source_owners).
 */
async function peopleInScope(db: Db, q: SummaryQuery): Promise<Person[]> {
  if (q.sources === undefined) return db.select({ id: users.id, name: users.displayName }).from(users);
  if (q.sources.length === 0) return [];
  return db.selectDistinct({ id: users.id, name: users.displayName })
    .from(sourceOwners).innerJoin(users, eq(users.id, sourceOwners.userId))
    .where(sql`${sourceOwners.source} IN (SELECT value FROM json_each(${JSON.stringify(q.sources)}))`);
}

const payslipsOf = (db: Db, people: Person[]) =>
  db.select().from(payslips).where(inArray(payslips.userId, people.map((p) => p.id)));
type PayslipRow = Awaited<ReturnType<typeof payslipsOf>>[number];

/** get_enhanced_savings_totals, for `people`. Null when no month qualifies. */
async function pensionFor(
  db: Db, q: SummaryQuery, scope: Scope, people: Person[], months: PayslipRow[],
): Promise<SummaryResponse["pension"]> {
  if (months.length === 0) return null;
  const flows = await netCashFlow(db, "month", { ...scope, month: undefined });
  const result = pensionSavings(
    flows.map((f) => ({ month: f.period, incomeCents: f.incomeCents, expensesCents: f.expensesCents })),
    months.map((m) => ({ ...m, ytdReconciled: m.ytdReconciled === null ? null : Boolean(m.ytdReconciled) })),
    q.year, q.month,
  );
  if (!result) return null;
  // Name only those whose payslips are in the figure, not everyone counted.
  const covered = new Set(result.months.map((m) => `${q.year}-${pad(m)}`));
  const paid = new Set(months.filter((m) => covered.has(m.month)).map((m) => m.userId));
  return { ...result, people: people.filter((p) => paid.has(p.id)).map((p) => p.name).sort() };
}

/** `yearIncome` is the year's monthly income by category, when the caller already has it. */
async function payrollFor(
  db: Db, q: SummaryQuery, scope: Scope, people: Person[], months: PayslipRow[],
  yearIncome: Awaited<ReturnType<typeof categoryBreakdown>> | null,
): Promise<SummaryResponse["payroll"]> {
  if (!months.some((m) => m.month.startsWith(`${q.year}-`))) return null;
  const income = yearIncome ?? await categoryBreakdown(db, "month", "income", { ...scope, month: undefined });
  const names = new Map(people.map((p) => [p.id, p.name]));
  return payrollFlow(
    months.map((m) => ({ ...m, person: names.get(m.userId)! })),
    income.map((r) => ({ month: r.period, category: r.category, amountCents: r.amountCents })),
    q.year, q.month,
  );
}

/** `now` decides whether the year is still running, so whether it has pacing. */
export async function buildSummary(db: Db, q: SummaryQuery, now = new Date()): Promise<SummaryResponse> {
  const scope: Scope = {
    includeHidden: q.includeHidden,
    sources: q.sources,
    year: String(q.year),
    month: q.month === null ? undefined : `${q.year}-${pad(q.month)}`,
  };
  const yearView = q.month === null;

  const [
    cashFlow, typeMonths, budgetRows, typeRows, expenseCats, incomeCats,
    expenseMerchants, incomeMerchants, hiddenCents, hiddenIncomeCents, patternRows,
  ] = await Promise.all([
    cashFlowTotals(db, scope),
    // All months in scope's sources: the split, the trend and the pacing all come from this one scan.
    spendingTypeByMonth(db, { includeHidden: scope.includeHidden, sources: scope.sources }),
    db.select().from(spendingTypeBudgets),
    db.select({ name: categories.name, spendingType: categories.spendingType }).from(categories),
    categoryBreakdown(db, "year", "expense", scope),
    categoryBreakdown(db, "year", "income", scope),
    merchantsInScope(db, "expense", scope),
    merchantsInScope(db, "income", scope),
    hiddenTagTotal(db, { sources: scope.sources, year: scope.year, month: scope.month }),
    hiddenTagTotal(db, { sources: scope.sources, year: scope.year, month: scope.month }, "income"),
    db.select({ pattern: tagExclusionPatterns.pattern }).from(tagExclusionPatterns).orderBy(asc(tagExclusionPatterns.id)),
  ]);

  const types = new Map(typeRows.map((t) => [t.name, t.spendingType]));
  const budget = (kind: SpendingKind) =>
    budgetRows.find((b) => b.spendingType === kind)?.annualBudgetCents ?? null;
  const inScope = (m: string) => (scope.month === undefined ? m.startsWith(`${scope.year}-`) : m === scope.month);
  // A year view's trend ends at the year's last month with spend, not at empty months after it.
  const trendEnd = scope.month
    ?? typeMonths.map((r) => r.period).filter(inScope).at(-1)
    ?? `${q.year}-12`;

  const categoryItems = (rows: typeof expenseCats, type: TransactionType): CategoryItem[] =>
    rows
      .map((r) => ({ category: r.category, spendingType: kindOf(types, r.category, type), amountCents: r.amountCents }))
      .sort((a, b) => b.amountCents - a.amountCents || a.category.localeCompare(b.category));
  const merchantItems = (rows: typeof expenseMerchants, type: TransactionType): MerchantItem[] =>
    rows.map((r) => ({ ...r, spendingType: kindOf(types, r.category, type) }));

  let monthlyTotals: MonthTotals[] | null = null;
  let monthly: SummaryResponse["monthly"] = null;
  let yearIncome: typeof incomeCats | null = null;
  if (yearView) {
    const [flows, expenseCells, incomeCells, history] = await Promise.all([
      netCashFlow(db, "month", scope),
      categoryBreakdown(db, "month", "expense", scope),
      categoryBreakdown(db, "month", "income", scope),
      categoryMonthTotalsAllTypes(db, scope),
    ]);
    yearIncome = incomeCells;
    const byMonth = new Map(flows.map((f) => [Number(f.period.slice(5, 7)), f]));
    monthlyTotals = Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      incomeCents: byMonth.get(i + 1)?.incomeCents ?? 0,
      expensesCents: byMonth.get(i + 1)?.expensesCents ?? 0,
    }));
    const stats = historicalStats(history);
    monthly = {
      expense: buildGrid(expenseCells, (c, m, a) => isAnomaly(stats, c, m, a)),
      income: buildGrid(incomeCells, () => false),
    };
  }

  const monthAverage = scope.month === undefined ? null : await averageBefore(db, scope.month, scope);

  const people = await peopleInScope(db, q);
  const slips = people.length ? await payslipsOf(db, people) : [];
  const [pension, payroll] = await Promise.all([
    pensionFor(db, q, scope, people, slips),
    payrollFor(db, q, scope, people, slips, yearIncome),
  ]);

  return {
    year: q.year,
    month: q.month,
    cashFlow,
    spendingType: {
      ...splitFor(typeMonths, inScope),
      essentialBudgetCents: budget("essential"),
      discretionaryBudgetCents: budget("discretionary"),
    },
    spendingTrend: spendingTrend(typeMonths, trendEnd),
    pacing: yearView && q.year === now.getUTCFullYear() ? spendingPacing(typeMonths, q.year) : null,
    expenseCategories: categoryItems(expenseCats, "expense"),
    incomeCategories: categoryItems(incomeCats, "income"),
    topMerchants: merchantItems(expenseMerchants, "expense"),
    topIncome: merchantItems(incomeMerchants, "income"),
    monthlyTotals,
    monthly,
    monthAverage,
    pension,
    payroll,
    hiddenCents,
    hiddenIncomeCents,
    excludedPatterns: patternRows.map((p) => p.pattern),
  };
}

/**
 * Replace the hidden-tag patterns (tag_settings.json's exclude_from_summary)
 * with `patterns`, in that order: the Summary lists them by id. The list goes
 * in as one JSON parameter, so its length never meets D1's bound-parameter cap.
 */
export async function setHiddenTagPatterns(db: Db, patterns: string[]): Promise<string[]> {
  await atomic(db, [
    sql`DELETE FROM tag_exclusion_patterns`,
    sql`INSERT INTO tag_exclusion_patterns (pattern)
        SELECT value FROM json_each(${JSON.stringify(patterns)}) ORDER BY key`,
  ]);
  return patterns;
}
