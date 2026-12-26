import { useState } from "react";
import { formatCents, formatPercent, savingsRate } from "../lib/money";
import { DESKTOP, useMediaQuery } from "../lib/useMediaQuery";
import type { SummaryResponse } from "../lib/types";

const GOOD = "text-income";
const BAD = "text-expense";

/** "▲ vs avg €X": higher or lower than the usual month. For spending, higher is the bad direction. */
function versusAverage(cents: number, average: number, higherIsBetter: boolean) {
  if (cents === average) return { text: `vs avg ${formatCents(average)}`, tone: "" };
  const higher = cents > average;
  return { text: `${higher ? "▲" : "▼"} vs avg ${formatCents(average)}`, tone: higher === higherIsBetter ? GOOD : BAD };
}

const UNRECONCILED = "A payslip's year-to-date pension does not add up for one of these months; check it on the Payslips page";

/**
 * "€X (Y%) with pension · Jan–Mar": saved with pension, beside or under the plain rate. Its meaning is on hover
 * and in hidden text for screen readers; the ⚠, when there is one, is a
 * button so a tap (no hover on a phone) shows why.
 */
function PensionLine(props: { pension: NonNullable<SummaryResponse["pension"]> }) {
  const { pension } = props;
  const [open, setOpen] = useState(false);
  const meaning = `Adds ${formatCents(pension.pensionCents)} of pension (${pension.people.join(" and ")}) to what was saved and to income`;
  return (
    <>
      <div className={`text-xs lg:text-right ${pension.rate >= 0 ? GOOD : BAD}`}>
        <span title={pension.reconciled ? meaning : UNRECONCILED}>
          {`${formatCents(pension.savedCents, { whole: true })} (${formatPercent(pension.rate)}) with pension · ${pension.coverageLabel}`}
        </span>
        <span className="sr-only">{meaning}</span>
        {!pension.reconciled && (
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
            aria-label="Year-to-date pension does not add up: why" className="ml-1 text-amber-600 dark:text-amber-400">⚠</button>
        )}
      </div>
      {open && <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{UNRECONCILED}</p>}
    </>
  );
}

export function CashFlowTiles(props: {
  cashFlow: SummaryResponse["cashFlow"];
  /** Month view only: what a typical earlier month looked like. */
  monthAverage: SummaryResponse["monthAverage"];
  /** Savings rate with pension; null hides the line. */
  pension: SummaryResponse["pension"];
}) {
  const compact = !useMediaQuery(DESKTOP);
  const { incomeCents, expensesCents } = props.cashFlow;
  const avg = props.monthAverage;
  const net = incomeCents - expensesCents;
  const rate = savingsRate(incomeCents, expensesCents);
  const tiles = [
    { label: "Income", value: formatCents(incomeCents, { compact }), tone: "text-income",
      versus: avg && versusAverage(incomeCents, avg.incomeCents, true) },
    { label: "Expenses", value: formatCents(expensesCents, { compact }), tone: "text-expense",
      versus: avg && versusAverage(expensesCents, avg.expensesCents, false) },
    { label: "Net", value: formatCents(net, { compact }), tone: net >= 0 ? GOOD : BAD, versus: null },
    { label: "Savings rate", value: formatPercent(rate), tone: rate === null ? "" : rate >= 0 ? GOOD : BAD,
      versus: null, below: props.pension && <PensionLine pension={props.pension} /> },
  ];
  // A year's only note is the pension, which fits on the tile's line when each is as wide as its content needs.
  const oneLine = avg === null;
  return (
    <section aria-label="Cash flow" className={`grid grid-cols-2 gap-2 md:grid-cols-4 ${oneLine ? "xl:grid-cols-[repeat(4,auto)]" : "md:gap-3"}`}>
      {tiles.map((t) => (
        <div key={t.label} className="rounded-xl border border-slate-200 px-3 py-1.5 dark:border-slate-800">
          {/* Side by side when wide: the panel they sit in is frozen, so its height is taken from the page. */}
          <div className="lg:flex lg:flex-wrap lg:items-baseline lg:justify-between lg:gap-x-2">
            <div className="text-xs uppercase tracking-wide text-slate-500 xl:-order-2">{t.label}</div>
            <div className={`text-xl font-semibold ${t.tone}`}>{t.value}</div>
            {"below" in t && t.below && <div className={`lg:w-full ${oneLine ? "xl:-order-1 xl:ml-auto xl:w-auto" : ""}`}>{t.below}</div>}
          </div>
          {t.versus && <div className={`text-xs lg:text-right ${t.versus.tone || "text-slate-500"}`}>{t.versus.text}</div>}
        </div>
      ))}
    </section>
  );
}
