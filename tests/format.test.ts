import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatBytes,
  formatClock,
  formatDuration,
  formatLoad,
  formatPercent,
  formatRate,
  formatWindow,
  NULL_TEXT,
} from "../lib/format.ts";

// formatClock renders host-local time, so pin the zone for this file.
process.env.TZ = "UTC";

test("formatBytes uses binary units with three significant digits", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1024), "1 KiB");
  assert.equal(formatBytes(100 * 1024 ** 3), "100 GiB");
  assert.equal(formatBytes(2 * 1024 ** 4), "2 TiB");
  assert.equal(formatBytes(1_000_000), "977 KiB");
  assert.equal(formatBytes(98 * 1024 ** 3), "98 GiB");
  assert.equal(formatBytes(null), NULL_TEXT);
  assert.equal(formatBytes(-1), NULL_TEXT);
});

test("formatRate is the byte formatter with a per-second unit", () => {
  assert.equal(formatRate(50_000), "48.8 KiB/s");
  assert.equal(formatRate(0), "0 B/s");
  assert.equal(formatRate(-5), "0 B/s");
  assert.equal(formatRate(null), NULL_TEXT);
});

test("formatPercent prints at most one decimal and never invents a zero", () => {
  assert.equal(formatPercent(63.6), "63.6%");
  assert.equal(formatPercent(64), "64%");
  assert.equal(formatPercent(99.96), "100%");
  assert.equal(formatPercent(0), "0%");
  assert.equal(formatPercent(null), NULL_TEXT);
});

test("formatLoad keeps two decimals so 1/5/15 line up in a column", () => {
  assert.equal(formatLoad(1.5), "1.50");
  assert.equal(formatLoad(0), "0.00");
  assert.equal(formatLoad(null), NULL_TEXT);
});

test("formatDuration reports the two most significant components", () => {
  assert.equal(formatDuration(59), "59s");
  assert.equal(formatDuration(60), "1m 0s");
  assert.equal(formatDuration(2 * 3_600 + 42 * 60), "2h 42m");
  assert.equal(formatDuration(3 * 86_400 + 4 * 3_600), "3d 4h");
  assert.equal(formatDuration(null), NULL_TEXT);
});

test("formatWindow describes the charted span from the real interval", () => {
  assert.equal(formatWindow(120, 3_000), "last 6 min");
  assert.equal(formatWindow(130, 3_000), "last 6.5 min");
  assert.equal(formatWindow(20, 1_000), "last 20 s");
  assert.equal(formatWindow(1_200, 3_000), "last 1 h");
  assert.equal(formatWindow(0, 3_000), "no history yet");
});

test("formatClock renders the sample's host-local wall clock", () => {
  assert.equal(formatClock("2026-01-02T03:04:05.000Z"), "03:04:05");
  assert.equal(formatClock(null), NULL_TEXT);
  assert.equal(formatClock("not a time"), NULL_TEXT);
});
