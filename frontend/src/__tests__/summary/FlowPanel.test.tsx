/** @vitest-environment jsdom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SummaryPage } from "../../summary/SummaryPage";
import { mockApi, summary } from "./fixtures";

const owners = {
  sources: [{ source: "Bank A", userId: 1 }, { source: "Card", userId: 2 }, { source: "Kid", userId: null }],
  users: [{ id: 1, name: "Ann" }, { id: 2, name: "Bob" }, { id: 3, name: "Cy" }],
};

function renderAt(url: string, own: typeof owners = owners) {
  const api = mockApi({
    owners: own,
    // Each person's groceries differ, so the chart shown can be told apart.
    summary: (u) => summary({
      expenseCategories: [{
        category: "Groceries", spendingType: "essential",
        amountCents: u.searchParams.getAll("sources").join() === "Card" ? 11_100 : 742_000,
      }],
    }),
  });
  vi.stubGlobal("fetch", vi.fn(api.fetch));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}><SummaryPage /></MemoryRouter>
    </QueryClientProvider>,
  );
  return () => api.calls.filter((u) => u.pathname === "/api/summary").map((u) => u.searchParams.getAll("sources"));
}

// The phone's list, which jsdom can read; the diagram needs a layout.
beforeEach(() => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => vi.unstubAllGlobals());

describe("FlowPanel", () => {
  it("shows everyone first, without a second request, and offers each account owner", async () => {
    const asked = renderAt("/?year=2026&tab=flow");
    const who = await screen.findByRole("group", { name: "Whose flow" });
    expect(within(who).getAllByRole("button").map((b) => b.textContent)).toEqual(["Everyone", "Ann", "Bob"]);
    expect(within(who).getByRole("button", { name: "Everyone" })).toHaveAttribute("aria-pressed", "true");
    expect(asked()).toEqual([[]]);
  });

  it("shows one person's accounts, and links to their transactions", async () => {
    const asked = renderAt("/?year=2026&tab=flow");
    await userEvent.click(await screen.findByRole("button", { name: "Bob" }));
    expect(await screen.findByRole("heading", { name: "Money flow: Bob" })).toBeInTheDocument();
    const flow = within(screen.getByRole("region", { name: "Money flow" }));
    await waitFor(() => expect(flow.getAllByText("€111.00")).not.toHaveLength(0));
    expect(asked()).toEqual([[], ["Card"]]);
    const link = new URL(flow.getByRole("link", { name: "Groceries" }).getAttribute("href")!, "http://localhost");
    expect(link.search).toContain("Card");
    expect(link.search).not.toContain("Bank");
  });

  it("opens on the person in the link", async () => {
    renderAt("/?year=2026&tab=flow&person=2");
    expect(await screen.findByRole("heading", { name: "Money flow: Bob" })).toBeInTheDocument();
  });

  it("falls back to everyone when the source filter leaves that person out", async () => {
    renderAt("/?year=2026&tab=flow&person=2&sources=Bank+A");
    expect(await screen.findByRole("heading", { name: "Money flow" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Whose flow" })).not.toBeInTheDocument();
  });
});
