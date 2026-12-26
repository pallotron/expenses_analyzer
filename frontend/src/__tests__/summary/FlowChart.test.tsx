/** @vitest-environment jsdom */
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FlowChart } from "../../summary/FlowChart";
import { summary } from "./fixtures";

const show = (desktop: boolean, data = summary()) => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: desktop, media: q, addEventListener() {}, removeEventListener() {} }));
  render(
    <MemoryRouter>
      <FlowChart data={data} href={(t) => (t.page === "payslips" ? "/payslips" : `/transactions?category=${t.category ?? ""}`)} />
    </MemoryRouter>,
  );
  return within(screen.getByRole("region", { name: "Money flow" }));
};
afterEach(() => vi.unstubAllGlobals());

describe("FlowChart", () => {
  it("is a list with links on a phone", () => {
    const flow = show(false);
    expect(flow.queryByText("Show as a list")).not.toBeInTheDocument();
    expect(flow.getByRole("link", { name: "Groceries" })).toHaveAttribute("href", "/transactions?category=Groceries");
    expect(flow.getByRole("heading", { name: /^Saved/ })).toBeInTheDocument();
  });

  it("offers the list beside the diagram on a desktop", () => {
    expect(show(true).getByText("Show as a list")).toBeInTheDocument();
  });

  it("says so when the period is empty", () => {
    const empty = summary({ cashFlow: { incomeCents: 0, expensesCents: 0 }, incomeCategories: [], expenseCategories: [] });
    expect(show(true, empty).getByText("Nothing in this period.")).toBeInTheDocument();
  });
});
