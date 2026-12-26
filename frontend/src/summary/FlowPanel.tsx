import { useSourceOwners } from "../accounts/queries";
import { FlowChart } from "./FlowChart";
import type { FlowTarget } from "./flow";
import type { SummaryResponse } from "../lib/types";
import type { SummaryParams } from "./params";
import { useSummary } from "./queries";

/**
 * The Flow tab: everyone's money, or one person's. A person's flow is the
 * Summary of the accounts they own (Accounts page), within the source filter.
 * Everyone's is what the page has already loaded.
 */
export function FlowPanel(props: {
  view: SummaryParams;
  everyone: SummaryResponse;
  href: (target: FlowTarget, sources: string[] | undefined) => string;
  onPerson: (id: number | null) => void;
}) {
  const { view } = props;
  const owners = useSourceOwners().data;
  const accounts = (owners?.sources ?? []).filter((s) => view.sources === undefined || view.sources.includes(s.source));
  const people = (owners?.users ?? []).filter((u) => accounts.some((s) => s.userId === u.id));
  const person = people.find((p) => p.id === view.person);
  const sources = person ? accounts.filter((s) => s.userId === person.id).map((s) => s.source) : view.sources;
  // A link to a person's flow waits for the owners, rather than showing everyone's first.
  const waiting = view.person !== null && owners === undefined;
  const own = useSummary({ ...view, sources }, person !== undefined);
  const data = person ? own.data : props.everyone;

  if (person && own.error) {
    return (
      <p role="alert" className="text-expense">Couldn't load the flow: {own.error.message}
        <button type="button" onClick={() => own.refetch()} className="ml-2 underline">Retry</button></p>
    );
  }
  if (waiting || !data) return <div className="h-40 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-900" aria-busy="true" />;

  const choices = [{ id: null, name: "Everyone" }, ...people];
  return (
    <div className={`transition-opacity ${person && own.isPlaceholderData ? "opacity-60" : ""}`}>
      <FlowChart key={person?.id} data={data} person={person?.name} href={(t) => props.href(t, sources)}
        controls={people.length > 1 && (
          <div role="group" aria-label="Whose flow" className="flex flex-wrap gap-1.5 text-sm print:hidden">
            {choices.map((c) => {
              const on = c.id === (person?.id ?? null);
              return (
                <button key={c.id ?? "everyone"} type="button" aria-pressed={on} onClick={() => props.onPerson(c.id)}
                  className={`rounded-full border px-3 py-1 ${on
                    ? "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900"
                    : "border-slate-300 dark:border-slate-700"}`}>
                  {c.name}
                </button>
              );
            })}
          </div>
        )} />
    </div>
  );
}
