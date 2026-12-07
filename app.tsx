// bb-plugin-system-monitor-graphs — frontend entry.
//
// Compiled by `bb plugin build` into dist/app.js + dist/app.css. React and
// @get-bb/plugin-sdk/app are provided by the BB app at load time (never bundled).
//
// The page reads one snapshot RPC (latest sample + bounded history) and refetches
// whenever the server's poll loop publishes its "metrics-sample" signal, so the
// numbers, bars, and charts all come from the same samples the server measured.
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  definePluginApp,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract, HistoryPoint, Sample, Snapshot } from "./server";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  DualSparkline,
  Sparkline,
} from "@/components/system-monitor/charts";
import {
  Bar,
  KeyValue,
  MetricCard,
  MetricValue,
  Note,
} from "@/components/system-monitor/primitives";
import { PLUGIN_GLYPHS } from "@/components/system-monitor/glyphs";
import { GLYPH_ICON_NAMES as ICON } from "@/lib/glyphs";
import { METRICS_SAMPLE_CHANNEL } from "@/lib/channels";
import {
  NULL_TEXT,
  formatBytes,
  formatClock,
  formatDuration,
  formatLoad,
  formatPercent,
  formatRate,
  formatWindow,
} from "@/lib/format";
import { cn, formatHomePathForDisplay } from "@/lib/utils";

/** Latest snapshot plus the realtime plumbing that keeps it current. */
function useMetrics() {
  const rpc = useRpc<typeof rpcContract>();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(() => {
    rpc.call("snapshot").then(
      (next) => {
        setSnapshot(next);
        setError(null);
      },
      (cause: unknown) => {
        setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
  }, [rpc]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  // Published by the server's poll loop after every sample, so this page and any
  // other window stay in step without each one polling separately.
  useRealtime(METRICS_SAMPLE_CHANNEL, refetch);

  const connection = useRealtimeConnectionState();
  useEffect(() => {
    // Signals are not buffered: after a reconnect, pull the newest sample once.
    if (connection === "connected") refetch();
  }, [connection, refetch]);

  return { snapshot, error, refetch, connection };
}

function series(
  history: readonly HistoryPoint[],
  pick: (point: HistoryPoint) => number | null,
): (number | null)[] {
  return history.map((point) => pick(point));
}

/** A percentage's color, so a strained host reads as strained. */
function loadTone(percent: number | null): string {
  if (percent !== null && percent >= 90) return "text-destructive";
  return "text-card-foreground";
}

function CpuCard({ sample, history }: { sample: Sample; history: readonly HistoryPoint[] }) {
  const cpu = sample.cpu;
  const load = cpu.loadAverage;
  return (
    <MetricCard title="CPU" icon={ICON.cpu} className="lg:col-span-2">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="min-w-0 shrink-0">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
            Utilization
          </div>
          <div
            className={cn(
              "mt-0.5 text-3xl font-semibold tabular-nums",
              loadTone(cpu.utilizationPercent),
            )}
          >
            {formatPercent(cpu.utilizationPercent)}
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground">
            {cpu.utilizationPercent === null
              ? "first sample"
              : `of ${cpu.coreCount ?? "?"} logical core${cpu.coreCount === 1 ? "" : "s"}`}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <Sparkline
            values={series(history, (point) => point.cpuPercent)}
            max={100}
            height={72}
            formatScale={() => "100%"}
            className="text-primary"
            label="CPU utilization over time"
          />
        </div>
      </div>
      <dl className="mt-4 grid gap-3 border-t border-border pt-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)]">
        <KeyValue label="Cores" value={cpu.coreCount === null ? NULL_TEXT : String(cpu.coreCount)} />
        <KeyValue label="Model" value={cpu.model ?? NULL_TEXT} />
        <KeyValue
          label="Load avg 1 / 5 / 15"
          value={
            load === null
              ? NULL_TEXT
              : `${formatLoad(load.one)} / ${formatLoad(load.five)} / ${formatLoad(load.fifteen)}`
          }
        />
      </dl>
    </MetricCard>
  );
}

function MemoryCard({ sample, history }: { sample: Sample; history: readonly HistoryPoint[] }) {
  const memory = sample.memory;
  return (
    <MetricCard title="Memory" icon={ICON.memory}>
      <div className="flex items-end justify-between gap-3">
        <div
          className={cn(
            "text-3xl font-semibold tabular-nums",
            loadTone(memory.utilizationPercent),
          )}
        >
          {formatPercent(memory.utilizationPercent)}
        </div>
        <div className="text-right text-sm text-muted-foreground">
          {formatBytes(memory.usedBytes)} of {formatBytes(memory.totalBytes)}
        </div>
      </div>
      <Bar
        percent={memory.utilizationPercent}
        label="Memory used"
        className="mt-3"
      />
      <dl className="mt-3 grid grid-cols-2 gap-3">
        <KeyValue label="Used" value={formatBytes(memory.usedBytes)} />
        <KeyValue label="Available" value={formatBytes(memory.availableBytes)} />
      </dl>
      <div className="mt-4">
        <Sparkline
          values={series(history, (point) => point.memoryPercent)}
          max={100}
          height={56}
          formatScale={() => "100%"}
          className="text-primary"
          label="Memory utilization over time"
        />
      </div>
    </MetricCard>
  );
}

function DiskCard({ sample }: { sample: Sample }) {
  const disk = sample.disk;
  const available = disk.availablePercent;
  return (
    <MetricCard title="Disk" icon={ICON.disk}>
      <dl className="grid grid-cols-2 gap-3">
        <MetricValue label="Total" value={formatBytes(disk.totalBytes)} />
        <MetricValue
          label="Available"
          value={formatBytes(disk.availableBytes)}
          hint={available === null ? NULL_TEXT : `${formatPercent(available)} free`}
        />
      </dl>
      <Bar percent={available} label="Disk available" className="mt-3" />
      <div className="mt-3">
        <Note>
          Free space on the filesystem holding{" "}
          <code className="font-mono text-[11px]">{formatHomePathForDisplay(disk.path)}</code>.
        </Note>
      </div>
    </MetricCard>
  );
}

interface InterfaceRow {
  name: string;
  kind: "physical" | "virtual";
  isUp: boolean | null;
  rx: number | null;
  tx: number | null;
}

const SHOWN_INTERFACES = 5;

function NetworkCard({ sample, history }: { sample: Sample; history: readonly HistoryPoint[] }) {
  const network = sample.network;
  const rows: InterfaceRow[] = [...network.interfaces]
    .map((entry) => ({
      name: entry.name,
      kind: entry.kind,
      isUp: entry.isUp,
      rx: entry.rxBytesPerSecond,
      tx: entry.txBytesPerSecond,
    }))
    .sort((left, right) => {
      const up = Number(right.isUp === true) - Number(left.isUp === true);
      if (up !== 0) return up;
      return (
        (right.rx ?? 0) +
        (right.tx ?? 0) -
        ((left.rx ?? 0) + (left.tx ?? 0))
      );
    });
  const active =
    network.upCount !== null
      ? `${network.upCount} active of ${network.interfaceCount}`
      : `${network.interfaceCount} known`;
  return (
    <MetricCard title="Network" icon={ICON.network} className="lg:col-span-2">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="min-w-0">
          <div className="grid grid-cols-2 gap-3">
            <MetricValue
              label="RX"
              value={formatRate(network.totalRxBytesPerSecond)}
              hint="received"
              className="text-primary"
            />
            <MetricValue
              label="TX"
              value={formatRate(network.totalTxBytesPerSecond)}
              hint="sent"
              className="text-success"
            />
          </div>
          <div className="mt-4 text-sm text-muted-foreground">
            {active} interface{network.interfaceCount === 1 ? "" : "s"}
          </div>
          <ul className="mt-2 space-y-1">
            {rows.slice(0, SHOWN_INTERFACES).map((row) => (
              <li key={row.name} className="flex items-center gap-2 text-[13px]">
                <span className="min-w-0 flex-1 truncate font-mono text-card-foreground">
                  {row.name}
                  {row.kind === "virtual" ? (
                    <span className="ml-1.5 text-[11px] text-muted-foreground">virtual</span>
                  ) : null}
                </span>
                <span
                  className={cn(
                    "w-10 text-right text-[11px] text-muted-foreground",
                    row.isUp === true && "text-card-foreground",
                  )}
                >
                  {row.isUp === null ? NULL_TEXT : row.isUp ? "up" : "down"}
                </span>
                <span className="w-20 text-right tabular-nums text-card-foreground">
                  {formatRate(row.rx)}
                </span>
                <span className="w-20 text-right tabular-nums text-card-foreground">
                  {formatRate(row.tx)}
                </span>
              </li>
            ))}
          </ul>
          {rows.length > SHOWN_INTERFACES ? (
            <Note>
              +{rows.length - SHOWN_INTERFACES} more interface
              {rows.length - SHOWN_INTERFACES === 1 ? "" : "s"} with no current traffic
            </Note>
          ) : null}
        </div>
        <div className="min-w-0">
          <DualSparkline
            first={series(history, (point) => point.rxBytesPerSecond)}
            second={series(history, (point) => point.txBytesPerSecond)}
            minimum={1_024}
            height={96}
            formatScale={(max) => `${formatBytes(max)}/s peak`}
            firstLabel="RX"
            secondLabel="TX"
          />
        </div>
      </div>
      {network.aggregated ? (
        <div className="mt-3">
          <Note>
            This platform reports byte totals per adapter, so RX/TX are
            machine-wide totals and the chart has no per-interface split.
          </Note>
        </div>
      ) : null}
    </MetricCard>
  );
}

function SystemCard({ sample }: { sample: Sample }) {
  const system = sample.system;
  const os = system.distribution ?? `${system.osType} ${system.kernel}`;
  return (
    <MetricCard title="System" icon="Info" className="lg:col-span-2">
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <KeyValue label="Hostname" value={system.hostname} />
        <KeyValue label="OS" value={os} title={`${system.osType} · ${system.platform}`} />
        <KeyValue label="Kernel" value={system.kernel} mono />
        <KeyValue label="Architecture" value={system.architecture} />
        <KeyValue label="Uptime" value={formatDuration(system.uptimeSeconds)} />
        <KeyValue label="Platform" value={system.platform} />
      </dl>
    </MetricCard>
  );
}

function StatusStrip({
  sample,
  intervalMs,
  sampleCount,
  connection,
  onRefresh,
}: {
  sample: Sample | null;
  intervalMs: number;
  sampleCount: number;
  connection: "connected" | "connecting" | "reconnecting";
  onRefresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <span
          className={cn(
            "size-1.5 rounded-full",
            connection === "connected" ? "bg-primary" : "bg-muted-foreground",
          )}
          aria-hidden
        />
        {connection === "connected"
          ? "live"
          : connection === "reconnecting"
            ? "reconnecting"
            : "connecting"}
      </span>
      <span>{sample === null ? "no sample yet" : `sample ${formatClock(sample.at)}`}</span>
      <span>every {Math.max(1, Math.round(intervalMs / 1000))} s</span>
      <span>{formatWindow(sampleCount, intervalMs)}</span>
        <Button variant="ghost" size="sm" className="h-6 px-2 text-[11px]" onClick={onRefresh}>
          <Icon name="ArrowReloadHorizontal" className="size-3.5" />
          Refresh
        </Button>
    </div>
  );
}

function Notes({ notes }: { notes: readonly string[] }) {
  if (notes.length === 0) return null;
  const unique = [...new Set(notes)];
  return (
    <div className="mt-3 space-y-1 rounded-lg border border-border bg-card px-4 py-3">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
        Availability
      </div>
      {unique.map((note) => (
        <Note key={note}>{note}</Note>
      ))}
    </div>
  );
}

function LoadingBody({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground"
    >
      {children}
    </div>
  );
}

function SystemMonitorPage() {
  const { snapshot, error, refetch, connection } = useMetrics();
  const sample = snapshot?.latest ?? null;
  const history = snapshot?.history ?? [];
  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto box-border w-full max-w-5xl px-4 pb-5 pt-3 md:px-5 md:pt-4">
        <StatusStrip
          sample={sample}
          intervalMs={snapshot?.intervalMs ?? 3_000}
          sampleCount={snapshot?.sampleCount ?? 0}
          connection={connection}
          onRefresh={refetch}
        />
        {error === null ? null : (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-4 py-3">
            <p role="alert" className="min-w-0 flex-1 text-sm text-destructive">
              {error}
            </p>
            <Button variant="outline" size="sm" onClick={refetch}>
              Retry
            </Button>
          </div>
        )}
        {snapshot === null ? (
          <div className="mt-4">
            <LoadingBody>
              {error === null ? "Loading system metrics…" : "No snapshot yet."}
            </LoadingBody>
          </div>
        ) : sample === null ? (
          <div className="mt-4">
            <LoadingBody>
              First sample arrives within {Math.max(1, Math.round(snapshot.intervalMs / 1000))} s.
            </LoadingBody>
          </div>
        ) : (
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            <CpuCard sample={sample} history={history} />
            <MemoryCard sample={sample} history={history} />
            <DiskCard sample={sample} />
            <NetworkCard sample={sample} history={history} />
            <SystemCard sample={sample} />
          </div>
        )}
        {sample === null ? null : <Notes notes={sample.notes} />}
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  // bb has no CPU/memory/disk/monitor marks in its built-in icon set, so the
  // plugin draws them once and registers them under its own id. Resolved names
  // outrank plugin branding in navigation and panel headers.
  for (const glyph of PLUGIN_GLYPHS) app.experimental_icons.register(glyph);

  app.slots.navPanel({
    id: "monitor",
    title: "System Monitor Graphs",
    icon: ICON.monitor,
    // Routed at /plugins/system-monitor-graphs/monitor.
    path: "monitor",
    component: SystemMonitorPage,
  });
});
