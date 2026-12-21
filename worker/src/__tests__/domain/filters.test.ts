import { describe, expect, it } from "vitest";

import { matchesText } from "../../domain/filters";

describe("matchesText exclusion", () => {
  it.each([
    ["travel:belgium", "-travel:", false],
    ["gifts,travel:belgium", "-TRAVEL:", false],
    ["gifts", "-travel:", true],
    ["", "-travel:", true],
    ["Groceries", '-"groceries"', false],
    ["Groceries & Fuel", '-"Groceries"', true],
    // Half-typed: nothing to exclude yet.
    ["Groceries", "-", true],
    ['The "Corner" Shop', '-"', true],
    ["", '-""', true],
    // Stray spaces around the term do not change what it excludes.
    ["travel:belgium", " -travel:", false],
    ["gifts", " -travel:", true],
    ["travel:belgium", "- travel: ", false],
    ["Eating out", "- ", true],
    // Only a leading hyphen excludes.
    ["e-bike shop", "e-bike", true],
    ["Cafe", "e-bike", false],
  ])("%j against %j is %j", (field, query, expected) => {
    expect(matchesText(field, query)).toBe(expected);
  });
});
