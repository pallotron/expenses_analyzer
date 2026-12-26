import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { ResponsiveContainer, Sankey, type SankeyLinkProps, type SankeyNodeProps } from "recharts";
import { formatCents } from "../lib/money";
import type { SummaryResponse } from "../lib/types";
import { DESKTOP, useMediaQuery } from "../lib/useMediaQuery";
import { usePrinting } from "../lib/usePrinting";
import { buildFlow, flowNotes, payScope, type Flow, type FlowNode, type FlowTarget, type FlowTone } from "./flow";

const COLOUR: Record<FlowTone, string> = {
  neutral: "var(--color-unclassified)",
  income: "var(--color-income)",
  essential: "var(--color-essential)",
  discretionary: "var(--color-discretionary)",
};

export type FlowHref = (target: FlowTarget) => string;

/** Room to the right of the last column for its labels. */
const LABELS = 230;

/** In the last column, whose length sets the chart's height. */
const isCategory = (n: FlowNode) => n.id.startsWith("out:") || n.id.startsWith("other:");

function Diagram(props: { flow: Flow; href: FlowHref }) {
  const navigate = useNavigate();
  const { nodes, links } = props.flow;
  const open = (n: FlowNode) => n.target && (() => navigate(props.href(n.target!)));
  const cursor = (n: FlowNode) => (n.target ? { cursor: "pointer" } : undefined);
  // What the pointer is on, by the label that names it. That label then shows
  // the exact amount: a floating box would cover the labels around it.
  const [hover, setHover] = useState<{ node: number; cents: number } | null>(null);
  const leave = () => setHover(null);
  const rows = nodes.filter(isCategory).length;

  const node = ({ x, y, width, height, index }: SankeyNodeProps) => {
    const n = nodes[index];
    // Between columns there is little width, so the amount goes under the name where the bar is tall enough.
    const stacked = height >= 30 && !isCategory(n);
    const exact = hover?.node === index ? hover.cents : null;
    return (
      <g key={n.id} onClick={open(n)} style={cursor(n)} onMouseLeave={leave}
        onMouseEnter={() => setHover({ node: index, cents: n.cents })}>
        <rect x={x} y={y} width={width} height={Math.max(1, height)} rx={2} fill={COLOUR[n.tone]} />
        {/* A halo in the page's colour keeps the label readable over a band. */}
        <text x={x + width + 6} y={y + height / 2} dy={stacked ? "-0.2em" : "0.35em"} fontSize={12} strokeWidth={3} strokeLinejoin="round"
          style={{ paintOrder: "stroke" }} className="fill-slate-900 stroke-white dark:fill-slate-100 dark:stroke-slate-950">
          {n.name}
          <tspan {...(stacked ? { x: x + width + 6, dy: "1.2em" } : { dx: 6 })} className={exact === null ? "fill-slate-500 dark:fill-slate-400" : "font-semibold"}>
            {exact === null ? formatCents(n.cents, { whole: true }) : formatCents(exact)}
          </tspan>
        </text>
      </g>
    );
  };
  const link = (l: SankeyLinkProps) => {
    const { source, target, value, tone } = links[l.index];
    const end = nodes[target];
    const half = Math.max(1, l.linkWidth) / 2;
    const edge = (d: number) => [l.sourceY + d, l.targetY + d];
    const [top0, top1] = edge(-half);
    const [low0, low1] = edge(half);
    // A band into a total is one source's money; any other is its end's.
    const named = ["pay", "bank"].includes(end.id) ? source : target;
    // A filled shape, not a thick line: a wide line's edges fold over themselves where it bends.
    return (
      <path key={l.index} onClick={open(end)} style={cursor(end)} fill={COLOUR[tone]} className="opacity-30 hover:opacity-50"
        onMouseLeave={leave}
        onMouseEnter={() => setHover({ node: named, cents: value })}
        d={`M${l.sourceX},${top0}C${l.sourceControlX},${top0} ${l.targetControlX},${top1} ${l.targetX},${top1}`
          + `L${l.targetX},${low1}C${l.targetControlX},${low1} ${l.sourceControlX},${low0} ${l.sourceX},${low0}Z`} />
    );
  };
  return (
    <div style={{ height: Math.max(420, rows * 30) }}>
      <ResponsiveContainer width="100%" height="100%">
        <Sankey data={{ nodes, links }} node={node} link={link} align="left" sort={false} nodeWidth={10} nodePadding={16}
          margin={{ top: 10, right: LABELS, bottom: 10, left: 4 }} />
      </ResponsiveContainer>
    </div>
  );
}

/** The same figures as text: the phone's view, and the keyboard's and screen reader's way in. */
function FlowList(props: { flow: Flow; href: FlowHref }) {
  return (
    <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
      {props.flow.groups.map((g) => (
        <div key={g.title}>
          <h3 className="mb-1.5 flex justify-between gap-3 border-b border-slate-200 pb-1 text-sm font-semibold dark:border-slate-800">
            <span>{g.title}</span>
            <span>{formatCents(g.items.reduce((a, n) => a + n.cents, 0))}</span>
          </h3>
          <ul className="flex flex-col gap-1">
            {g.items.map((n) => (
              <li key={n.id} className="flex justify-between gap-3 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: COLOUR[n.tone] }} />
                  {n.target ? <Link to={props.href(n.target)} className="truncate hover:underline">{n.name}</Link> : <span className="truncate">{n.name}</span>}
                </span>
                <span className="shrink-0">{formatCents(n.cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Where the money came from and where it went. A Sankey is unreadable on a phone, so there it is a list. */
export function FlowChart(props: {
  data: Pick<SummaryResponse, "cashFlow" | "expenseCategories" | "incomeCategories" | "payroll">;
  href: FlowHref;
  /** Whose flow it is, when not everyone's. */
  person?: string;
  /** The choice of person, beside the title. */
  controls?: ReactNode;
}) {
  const desktop = useMediaQuery(DESKTOP);
  const printing = usePrinting();
  const flow = buildFlow(props.data);
  const scope = payScope(props.data.payroll);
  const notes = flowNotes(props.data.payroll);
  return (
    <section aria-label="Money flow" className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-600 dark:text-slate-400">Money flow{props.person && `: ${props.person}`}</h2>
          {scope && <p className="text-xs text-slate-500">{scope}</p>}
        </div>
        {props.controls}
      </div>
      {!flow && <p className="text-sm text-slate-500">Nothing in this period.</p>}
      {flow && (desktop && !printing ? (
        <>
          <Diagram flow={flow} href={props.href} />
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-slate-600 dark:text-slate-400">Show as a list</summary>
            <div className="mt-3"><FlowList flow={flow} href={props.href} /></div>
          </details>
        </>
      ) : <FlowList flow={flow} href={props.href} />)}
      {notes.length > 0 && (
        <ul aria-label="Notes" className="mt-3 flex flex-col gap-1 text-xs text-slate-500">
          {notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}
    </section>
  );
}
