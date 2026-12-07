// Sparklines for System Monitor. Hand-drawn SVG: no chart library, and every
// series is painted with `currentColor` so the caller picks it up with a host
// token class (`text-primary`, `text-success`, …) and follows the user's palette.
import * as React from "react";
import { buildSeries, scaleMax, type SeriesGeometry } from "../../lib/chart";
import { cn } from "../../lib/utils";

const STROKE_WIDTH = 1.5;
/** The chart box draws a 1px border on each side, so the plot is inset by 2. */
const BORDER_INSET = 2;

/** Measure the chart box's content width, so a drawn line never touches its border. */
function useChartBox(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = React.useState(0);
  React.useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

interface ChartBoxProps {
  height: number;
  children: React.ReactNode;
  empty: boolean;
  className?: string;
  boxRef: React.RefObject<HTMLDivElement | null>;
  label: string;
}

function ChartBox({ height, children, empty, className, boxRef, label }: ChartBoxProps) {
  return (
    <div
      ref={boxRef}
      role="img"
      aria-label={label}
      className={cn(
        "relative overflow-hidden rounded-md border border-border bg-muted/40",
        className,
      )}
      style={{ height }}
    >
      {empty ? (
        <div className="flex h-full items-center justify-center text-[11px] text-muted-foreground">
          collecting samples…
        </div>
      ) : (
        children
      )}
    </div>
  );
}

function SeriesBody({ geometry }: { geometry: SeriesGeometry }) {
  const last = geometry.points[geometry.points.length - 1];
  const isolated = geometry.points.length === 1;
  return (
    <>
      {geometry.areaPath === "" ? null : (
        <path d={geometry.areaPath} fill="currentColor" fillOpacity={0.16} />
      )}
      <path
        d={geometry.linePath}
        fill="none"
        stroke="currentColor"
        strokeWidth={STROKE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {isolated && last !== undefined ? (
        <circle cx={last.x} cy={last.y} r={STROKE_WIDTH} fill="currentColor" />
      ) : null}
      {!isolated && last !== undefined ? (
        <circle cx={last.x} cy={last.y} r={2.5} fill="currentColor" />
      ) : null}
    </>
  );
}

function ChartFooter({ left, right }: { left: string; right: string }) {
  return (
    <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
      <span>{left}</span>
      <span>{right}</span>
    </div>
  );
}

export interface SparklineProps {
  values: readonly (number | null)[];
  /** Top of the chart in the series' own units. */
  max?: number;
  minimum?: number;
  niceMax?: boolean;
  height?: number;
  formatScale: (max: number) => string;
  /** Token text class that paints the line and its fill, e.g. "text-primary". */
  className?: string;
  label?: string;
}

export function Sparkline({
  values,
  max,
  minimum,
  niceMax,
  height = 64,
  formatScale,
  className,
  label,
}: SparklineProps) {
  const [boxRef, width] = useChartBox();
  const top = max ?? scaleMax(values, { minimum, nice: niceMax });
  const plotHeight = Math.max(12, height - BORDER_INSET);
  const geometry = width > 0 ? buildSeries(values, width, plotHeight, top) : null;
  return (
    <div className={cn("w-full", className)}>
      <ChartBox
        height={height}
        empty={geometry === null}
        boxRef={boxRef}
        label={label ?? "trend"}
      >
        {geometry === null ? null : (
          <svg width={width} height={plotHeight}>
            <SeriesBody geometry={geometry} />
          </svg>
        )}
      </ChartBox>
      <ChartFooter left="0" right={formatScale(top)} />
    </div>
  );
}

export interface DualSparklineProps {
  first: readonly (number | null)[];
  second: readonly (number | null)[];
  minimum?: number;
  height?: number;
  formatScale: (max: number) => string;
  /** Token text classes for each series. */
  firstClassName?: string;
  secondClassName?: string;
  firstLabel: string;
  secondLabel: string;
}

/** Both series share one scale so their heights are directly comparable. */
export function DualSparkline({
  first,
  second,
  minimum,
  height = 92,
  formatScale,
  firstClassName = "text-primary",
  secondClassName = "text-success",
  firstLabel,
  secondLabel,
}: DualSparklineProps) {
  const [boxRef, width] = useChartBox();
  const top = scaleMax([...first, ...second], { minimum, nice: true });
  const plotHeight = Math.max(12, height - BORDER_INSET);
  const firstGeometry = width > 0 ? buildSeries(first, width, plotHeight, top) : null;
  const secondGeometry = width > 0 ? buildSeries(second, width, plotHeight, top) : null;
  const empty = firstGeometry === null && secondGeometry === null;
  return (
    <div className="w-full">
      <ChartBox
        height={height}
        empty={empty}
        boxRef={boxRef}
        label={`${firstLabel} and ${secondLabel} trend`}
      >
        {empty ? null : (
          <svg width={width} height={plotHeight}>
            {firstGeometry === null ? null : (
              <g className={firstClassName}>
                <SeriesBody geometry={firstGeometry} />
              </g>
            )}
            {secondGeometry === null ? null : (
              <g className={secondClassName}>
                <SeriesBody geometry={secondGeometry} />
              </g>
            )}
          </svg>
        )}
      </ChartBox>
      <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
        <div className="flex items-center gap-3">
          <SeriesLegend className={firstClassName} label={firstLabel} />
          <SeriesLegend className={secondClassName} label={secondLabel} />
        </div>
        <span>{formatScale(top)}</span>
      </div>
    </div>
  );
}

function SeriesLegend({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn("inline-block h-0.5 w-3 rounded-full bg-current", className)} />
      <span>{label}</span>
    </span>
  );
}
