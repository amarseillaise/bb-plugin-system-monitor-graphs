// Chart geometry for System Monitor sparklines. Pure math so the scaling rules
// (what a line's height means) are testable without a DOM.

export interface ChartPoint {
  x: number;
  y: number;
}

export interface SeriesGeometry {
  /** One "M … L …" subpath per run of consecutive non-null values. */
  linePath: string;
  /** Filled region under each run, closed to the baseline. */
  areaPath: string;
  /** Every plotted point, used to draw isolated samples as dots. */
  points: ChartPoint[];
  /** The value that maps to the top of the chart. */
  max: number;
  baseline: number;
}

export interface ScaleOptions {
  /** Floor for the top of the scale, so near-idle series still fill the chart. */
  minimum?: number;
  /** Snap the top of the scale to a 1/2/2.5/5 x 10^n step. */
  nice?: boolean;
}

/** Largest value in the series, floored at `minimum` (default 1) and snapped to a nice step. */
export function scaleMax(values: readonly (number | null)[], options: ScaleOptions = {}): number {
  let max = 0;
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value) && value > max) max = value;
  }
  const minimum = options.minimum ?? 1;
  if (max < minimum) return minimum;
  return options.nice === true ? niceCeil(max) : max;
}

/** Round up to the nearest 1, 2, 2.5 or 5 times a power of ten: 8.6k -> 10k. */
export function niceCeil(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const steps = [1, 2, 2.5, 5, 10];
  for (const step of steps) {
    if (normalized <= step) return step * magnitude;
  }
  return 10 * magnitude;
}

/**
 * Map a series into an SVG viewBox of `width` x `height`.
 *
 * Nulls are gaps, never zeros: a sample where a metric was unavailable breaks
 * the line instead of drawing a false valley. Values are clamped into
 * [0, max]; `pad` keeps a full-height stroke inside the box.
 */
export function buildSeries(
  values: readonly (number | null)[],
  width: number,
  height: number,
  max: number,
  pad = 2,
): SeriesGeometry | null {
  if (width <= 0 || height <= 0 || max <= 0) return null;
  const count = values.length;
  if (count === 0) return null;

  const innerHeight = Math.max(1, height - pad * 2);
  const baseline = pad + innerHeight;
  const x = (index: number): number =>
    count === 1 ? width : (index / (count - 1)) * width;
  const y = (value: number): number =>
    baseline - (Math.min(max, Math.max(0, value)) / max) * innerHeight;

  const points: ChartPoint[] = [];
  const lineSubpaths: string[] = [];
  const areaSubpaths: string[] = [];

  let run: ChartPoint[] = [];
  const flush = (): void => {
    if (run.length === 1) {
      const only = run[0]!;
      lineSubpaths.push(`M ${fmt(only.x)} ${fmt(only.y)} L ${fmt(only.x)} ${fmt(only.y)}`);
      return;
    }
    if (run.length < 2) return;
    const first = run[0]!;
    const last = run[run.length - 1]!;
    lineSubpaths.push(
      `M ${fmt(first.x)} ${fmt(first.y)} ${run
        .slice(1)
        .map((point) => `L ${fmt(point.x)} ${fmt(point.y)}`)
        .join(" ")}`,
    );
    areaSubpaths.push(
      `M ${fmt(first.x)} ${fmt(baseline)} L ${fmt(first.x)} ${fmt(first.y)} ${run
        .slice(1)
        .map((point) => `L ${fmt(point.x)} ${fmt(point.y)}`)
        .join(" ")} L ${fmt(last.x)} ${fmt(baseline)} Z`,
    );
  };

  for (let index = 0; index < count; index += 1) {
    const value = values[index];
    if (typeof value === "number" && Number.isFinite(value)) {
      const point = { x: x(index), y: y(value) };
      points.push(point);
      run.push(point);
    } else {
      flush();
      run = [];
    }
  }
  flush();

  if (points.length === 0) return null;
  return {
    linePath: lineSubpaths.join(" "),
    areaPath: areaSubpaths.join(" "),
    points,
    max,
    baseline,
  };
}

function fmt(value: number): string {
  return Number(value.toFixed(2)).toString();
}
