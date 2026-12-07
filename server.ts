// bb-plugin-system-monitor-graphs — backend entry.
//
// One background service samples the machine bb's server runs on (CPU, memory,
// disk, network, system) on a fixed interval, keeps a bounded in-memory history
// of those samples, and publishes a realtime signal after each one so every open
// System Monitor page refetches. The page is the only consumer; there is no CLI
// command and no data leaves the machine.
//
// Metric collection itself lives in metrics.ts, which imports nothing from bb so
// it can be run or tested standalone.
import { homedir } from "node:os";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { createMetricsCollector, type MetricsSample } from "./metrics.ts";
import { METRICS_SAMPLE_CHANNEL } from "./lib/channels.ts";

const loadAverageSchema = z.object({
  one: z.number(),
  five: z.number(),
  fifteen: z.number(),
});

const cpuSchema = z.object({
  utilizationPercent: z.number().nullable(),
  coreCount: z.number().int().nullable(),
  model: z.string().nullable(),
  loadAverage: loadAverageSchema.nullable(),
});

const memorySchema = z.object({
  totalBytes: z.number().nullable(),
  usedBytes: z.number().nullable(),
  availableBytes: z.number().nullable(),
  utilizationPercent: z.number().nullable(),
});

const diskSchema = z.object({
  path: z.string(),
  totalBytes: z.number().nullable(),
  availableBytes: z.number().nullable(),
  availablePercent: z.number().nullable(),
});

const networkInterfaceSchema = z.object({
  name: z.string(),
  kind: z.enum(["physical", "virtual"]),
  isUp: z.boolean().nullable(),
  rxBytesPerSecond: z.number().nullable(),
  txBytesPerSecond: z.number().nullable(),
});

const networkSchema = z.object({
  interfaces: z.array(networkInterfaceSchema),
  interfaceCount: z.number().int(),
  upCount: z.number().int().nullable(),
  totalRxBytesPerSecond: z.number().nullable(),
  totalTxBytesPerSecond: z.number().nullable(),
  aggregated: z.boolean(),
  countersSource: z
    .enum(["proc-net-dev", "netstat-aggregate", "netstat-names"])
    .nullable(),
});

const systemSchema = z.object({
  hostname: z.string(),
  platform: z.string(),
  osType: z.string(),
  distribution: z.string().nullable(),
  kernel: z.string(),
  architecture: z.string(),
  uptimeSeconds: z.number().int(),
});

const sampleSchema = z.object({
  at: z.string(),
  cpu: cpuSchema,
  memory: memorySchema,
  disk: diskSchema,
  network: networkSchema,
  system: systemSchema,
  notes: z.array(z.string()),
});

/** One chart point per sample; nulls mark samples where that metric was unavailable. */
const historyPointSchema = z.object({
  at: z.string(),
  cpuPercent: z.number().nullable(),
  memoryPercent: z.number().nullable(),
  rxBytesPerSecond: z.number().nullable(),
  txBytesPerSecond: z.number().nullable(),
});

export type Snapshot = z.infer<typeof snapshotSchema>;
export type Sample = z.infer<typeof sampleSchema>;
export type HistoryPoint = z.infer<typeof historyPointSchema>;

const snapshotSchema = z.object({
  /** The most recent complete sample, null before the first one lands. */
  latest: sampleSchema.nullable(),
  /** Oldest first, capped at `historyLimit`. */
  history: z.array(historyPointSchema),
  /** Filled after the first sample; null while the collector is warming up. */
  system: systemSchema.nullable(),
  intervalMs: z.number().int(),
  historyLimit: z.number().int(),
  /** Samples currently held, so the page can say how much history exists. */
  sampleCount: z.number().int(),
  /** The filesystem the disk card measures. */
  diskPath: z.string(),
});

export const rpcContract = defineRpcContract({
  snapshot: {
    input: z.null(),
    output: snapshotSchema,
  },
});

/** Payload is `{ at }`; the page refetches the snapshot through RPC. */
const SAMPLE_SIGNAL = METRICS_SAMPLE_CHANNEL;

const DEFAULT_INTERVAL_MS = 3_000;
const DEFAULT_HISTORY_LIMIT = 120;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function toHistoryPoint(sample: MetricsSample): z.infer<typeof historyPointSchema> {
  return {
    at: sample.at,
    cpuPercent: sample.cpu.utilizationPercent,
    memoryPercent: sample.memory.utilizationPercent,
    rxBytesPerSecond: sample.network.totalRxBytesPerSecond,
    txBytesPerSecond: sample.network.totalTxBytesPerSecond,
  };
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    pollIntervalMs: {
      type: "number",
      label: "Poll interval (ms)",
      default: DEFAULT_INTERVAL_MS,
      experimental_schema: z
        .number()
        .int()
        .min(1_000, "At least 1000 ms")
        .max(60_000, "At most 60000 ms"),
    },
    historyLimit: {
      type: "number",
      label: "Chart history (samples)",
      default: DEFAULT_HISTORY_LIMIT,
      experimental_schema: z
        .number()
        .int()
        .min(20, "At least 20 samples")
        .max(600, "At most 600 samples"),
    },
  });

  let latest: MetricsSample | null = null;
  let history: z.infer<typeof historyPointSchema>[] = [];
  let diskPath = "";

  // bb.server is bind-gated, so resolve the measured filesystem when the
  // service starts (after the factory has completed) rather than at load.
  function resolveDiskPath(): string {
    try {
      const dir = bb.server.experimental_dataDir;
      return typeof dir === "string" && dir !== "" ? dir : homedir();
    } catch {
      return homedir();
    }
  }

  bb.background.service("metrics-poll", {
    async start(signal) {
      const { pollIntervalMs, historyLimit } = await settings.get();
      const collector = createMetricsCollector({ diskPath: resolveDiskPath() });
      diskPath = collector.diskPath;
      await collector.prime();
      bb.log.info(`sampling ${collector.platform} every ${pollIntervalMs} ms (disk: ${diskPath})`);
      // Prime and the first sample must be a real interval apart, otherwise the
      // first CPU utilization and the first RX/TX rates have no window to divide.
      await sleep(pollIntervalMs, signal);
      while (!signal.aborted) {
        const config = await settings.get();
        const sample = await collector.collect();
        latest = sample;
        history = [...history, toHistoryPoint(sample)].slice(-config.historyLimit);
        bb.realtime.publish(SAMPLE_SIGNAL, { at: sample.at });
        await sleep(config.pollIntervalMs, signal);
      }
    },
  });

  bb.rpc.register(rpcContract, {
    async snapshot() {
      const { pollIntervalMs, historyLimit } = await settings.get();
      history = history.slice(-historyLimit);
      return {
        latest,
        history,
        system: latest?.system ?? null,
        intervalMs: pollIntervalMs,
        historyLimit,
        sampleCount: history.length,
        diskPath,
      };
    },
  });

  bb.onDispose(() => {
    latest = null;
    history = [];
    bb.log.info("disposed");
  });
}
