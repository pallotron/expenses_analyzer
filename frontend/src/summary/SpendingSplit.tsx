import { useState } from "react";
import { Link } from "react-router";
import { Chevron } from "../lib/Chevron";
import { formatCents } from "../lib/money";
import type { SpendingPacing, SummaryResponse } from "../lib/types";
import { usePrinting } from "../lib/usePrinting";

/** Whole euros: with cents, each side runs to a second line. The tiles have the exact totals. */
const euros = (cents: number) => formatCents(cents, { whole: true });

const DAY = new Intl.DateTimeFormat("en-IE", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * _build_spending_type_line: the split, and each side against its budget. In
 * the year still running, each side is paced instead: where the year is
 * heading against its budget. How that is worked out, and spend with no type,
 * are behind Details, to keep the frozen panel short.
 */
export function SpendingSplit(props: {
  split: SummaryResponse["spendingType"]; pacing?: SpendingPacing | null; monthView: boolean; onEdit?: () => void;
}) {
  const { essentialCents, discretionaryCents, unclassifiedCents } = props.split;
  const pacing = props.pacing ?? null;
  const [open, setOpen] = useState(false);
  // Paper has nothing to click: the details print.
  const showDetails = usePrinting() || open;
  const total = essentialCents + discretionaryCents;
  const share = (c: number) => (total > 0 ? Math.round((c / total) * 100) : 0);
  const divisor = props.monthView ? 12 : 1;
  const period = props.monthView ? "/mo" : "/yr";

  const budgetLine = (cents: number, annual: number | null) => {
    if (annual === null) return null;
    const budget = annual / divisor;
    const used = budget ? Math.round((cents / budget) * 100) : null;
    return (
      <span className={cents <= budget ? "text-income" : "text-expense"}>
        {" "}· {used}% of {euros(budget)}{period}
      </span>
    );
  };

  const paceLine = (pace: SpendingPacing["essential"], annual: number | null) => {
    if (annual === null) return <span className="text-slate-600 dark:text-slate-400"> · heading for {euros(pace.projectedCents)}</span>;
    return (
      <span className={pace.projectedCents <= annual ? "text-income" : "text-expense"}>
        {" "}· heading for {euros(pace.projectedCents)} of {euros(annual)}
      </span>
    );
  };

  const side = (label: string, cents: number, annual: number | null, pace: SpendingPacing["essential"] | undefined, tone: string) => (
    <div>
      <span className={`mr-1 inline-block h-2 w-2 rounded-full ${tone}`} />
      <span className="font-medium">{label}</span> {euros(cents)} ({share(cents)}%)
      {pace ? paceLine(pace, annual) : budgetLine(cents, annual)}
    </div>
  );

  const { essentialBudgetCents, discretionaryBudgetCents } = props.split;
  const budgetedSoFar = pacing ? [
    essentialBudgetCents !== null && `${euros(essentialBudgetCents * pacing.elapsed)} essential`,
    discretionaryBudgetCents !== null && `${euros(discretionaryBudgetCents * pacing.elapsed)} discretionary`,
  ].filter(Boolean) : [];
  const hasDetails = unclassifiedCents > 0 || pacing !== null;

  return (
    <section aria-label="Essential and discretionary" className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm dark:border-slate-800">
      <div className="mb-1.5 flex h-2 gap-0.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        {/* Empty segments are left out, or the gap would draw a sliver for them. */}
        {essentialCents > 0 && <div className="bg-essential" style={{ width: `${share(essentialCents)}%` }} />}
        {discretionaryCents > unclassifiedCents && (
          <div className="bg-discretionary" style={{ width: `${share(discretionaryCents - unclassifiedCents)}%` }} />
        )}
        {unclassifiedCents > 0 && <div className="bg-unclassified" style={{ width: `${share(unclassifiedCents)}%` }} />}
      </div>
      <div className="flex flex-col gap-1 md:flex-row md:gap-6">
        {side("Essential", essentialCents, props.split.essentialBudgetCents, pacing?.essential, "bg-essential")}
        {side("Discretionary", discretionaryCents, props.split.discretionaryBudgetCents, pacing?.discretionary, "bg-discretionary")}
        <div className="flex gap-3 md:ml-auto print:hidden">
          {hasDetails && (
            <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
              className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
              <Chevron dir={open ? "down" : "right"} size={12} /> Details
            </button>
          )}
          {props.onEdit && (
            <button type="button" onClick={props.onEdit} aria-label="Edit budgets" className="underline">Edit…</button>
          )}
        </div>
      </div>
      {hasDetails && showDetails && (
        <div className="mt-1 flex flex-col gap-0.5 text-xs text-slate-500">
          {unclassifiedCents > 0 && (
            <p>
              <span className="mr-1 inline-block h-2 w-2 rounded-full bg-unclassified" />
              {formatCents(unclassifiedCents)} ({share(unclassifiedCents)}%) is in categories with no type, counted as
              discretionary.{" "}
              <Link to="/budgets" className="underline print:hidden">Give them a type</Link>
            </p>
          )}
          {pacing && (
            <p>
              Year so far: to {DAY.format(new Date(`${pacing.asOf}T00:00:00Z`))}, the latest expense
              ({Math.round(pacing.elapsed * 100)}% of the year).{" "}
              {pacing.basis === "last-year"
                ? "The rest of the year is projected as last year spent it."
                : "The rest of the year is projected at this year's rate so far."}
              {budgetedSoFar.length > 0 && ` Budgeted so far: ${budgetedSoFar.join(", ")}.`}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
