import { test } from "node:test";
import assert from "node:assert/strict";
import { isIsoDate, parseDateOption } from "./options.ts";

test("--date takes a real day written as YYYY-MM-DD", () => {
  assert.equal(parseDateOption(["in.jsonl", "out.jsonl", "--date", "2025-11-05"]), "2025-11-05");
  assert.equal(parseDateOption(["in.jsonl", "out.jsonl"]), undefined);
  assert.ok(isIsoDate("2024-02-29"));
  for (const bad of ["2026-02-30", "14/12/2026", "2026-12-1", "", "hoy"]) assert.ok(!isIsoDate(bad), bad);
});
