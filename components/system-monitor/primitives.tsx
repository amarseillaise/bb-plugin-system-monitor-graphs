import * as React from "react";
import { Card } from "../ui/card";
import { Icon, type IconName } from "../ui/icon";
import { cn } from "../../lib/utils";

/** Card shell shared by every metric group: icon, title, then padded content. */
export function MetricCard({
  title,
  icon,
  children,
  className,
  contentClassName,
}: {
  title: string;
  icon: IconName;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <Card className={cn("min-w-0", className)}>
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <Icon name={icon} className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-tight">
          {title}
        </h2>
      </div>
      <div className={cn("p-4", contentClassName)}>{children}</div>
    </Card>
  );
}

export function KeyValue({
  label,
  value,
  title,
  mono,
  className,
}: {
  label: string;
  value: React.ReactNode;
  title?: string;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div
        title={title ?? (typeof value === "string" ? value : undefined)}
        className={cn(
          "mt-0.5 truncate text-sm text-card-foreground",
          mono && "font-mono text-[13px]",
        )}
      >
        {value}
      </div>
    </div>
  );
}

/** Headline number with a label above it, used for RX/TX and disk totals. */
export function MetricValue({
  label,
  value,
  className,
  hint,
}: {
  label: string;
  value: React.ReactNode;
  className?: string;
  hint?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className="mt-0.5 truncate text-xl font-semibold tabular-nums text-card-foreground">
        {value}
      </div>
      {hint === undefined ? null : (
        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{hint}</div>
      )}
    </div>
  );
}

/**
 * Fill bar. The filled length is the same number the card prints, so a bar and
 * its label can never disagree; `null` renders an empty track rather than a guess.
 */
export function Bar({
  percent,
  className,
  label,
}: {
  percent: number | null;
  className?: string;
  label: string;
}) {
  const clamped = percent === null ? 0 : Math.min(100, Math.max(0, percent));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent === null ? undefined : clamped}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className={cn(
          "h-full rounded-full bg-primary transition-[width] duration-700 ease-out",
          clamped >= 90 && "bg-destructive",
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] leading-relaxed text-muted-foreground">{children}</p>;
}
