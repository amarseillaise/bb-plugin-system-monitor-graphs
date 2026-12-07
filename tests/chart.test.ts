import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSeries, niceCeil, scaleMax } from "../lib/chart.ts";

test("scaleMax takes the largest value and floors tiny series", () => {
  assert.equal(scaleMax([null, 5, 3]), 5);
  assert.equal(scaleMax([]), 1);
  assert.equal(scaleMax([null, null]), 1);
  assert.equal(scaleMax([0]), 1);
  assert.equal(scaleMax([100], { minimum: 1_024 }), 1_024);
});

test("scaleMax can snap to a readable top of scale", () => {
  assert.equal(scaleMax([1_500], { nice: true }), 2_000);
  assert.equal(scaleMax([8_600], { nice: true }), 10_000);
  assert.equal(niceCeil(0), 1);
  assert.equal(niceCeil(25_000), 25_000);
});

test("buildSeries maps values to an SVG box with the top of the scale at the pad", () => {
  const series = buildSeries([50, 25], 100, 40, 100);
  assert.notEqual(series, null);
  assert.equal(series!.baseline, 38);
  assert.deepEqual(series!.points, [
    { x: 0, y: 20 },
    { x: 100, y: 29 },
  ]);
  assert.equal(series!.linePath, "M 0 20 L 100 29");
  assert.equal(series!.areaPath, "M 0 38 L 0 20 L 100 29 L 100 38 Z");
});

test("a full-scale value touches the top pad and a zero value sits on the baseline", () => {
  const series = buildSeries([100, 0], 100, 40, 100);
  assert.deepEqual(series!.points, [
    { x: 0, y: 2 },
    { x: 100, y: 38 },
  ]);
});

test("nulls break the line into separate subpaths instead of drawing a valley", () => {
  const series = buildSeries([1, null, 1], 100, 10, 1);
  assert.equal(series!.points.length, 2);
  assert.equal((series!.linePath.match(/M /g) ?? []).length, 2);
  // A lone sample has no area to fill; it is drawn as a dot instead.
  assert.equal(series!.areaPath, "");
});

test("buildSeries clamps out-of-range values into the box", () => {
  const series = buildSeries([150, 50], 10, 10, 100);
  assert.deepEqual(series!.points, [
    { x: 0, y: 2 },
    { x: 10, y: 5 },
  ]);
});

test("buildSeries returns null when there is nothing to plot", () => {
  assert.equal(buildSeries([], 100, 40, 100), null);
  assert.equal(buildSeries([null, null], 100, 40, 100), null);
  assert.equal(buildSeries([1], 0, 40, 100), null);
});

test("a single sample is plotted at the right edge so the dot stays visible", () => {
  const series = buildSeries([7], 100, 40, 10);
  assert.deepEqual(series!.points, [{ x: 100, y: 12.8 }]);
});
