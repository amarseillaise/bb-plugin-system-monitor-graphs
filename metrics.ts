// System metric collection for bb-plugin-system-monitor-graphs.
//
// Pure Node (no bb APIs, no third-party packages) so the collector can be run
// standalone and unit-tested without a bb server. Every metric is read from a
// real kernel source; when a source does not exist on the current platform the
// field is null and a note explains why — nothing is estimated or fabricated.
//
// Sources
//   CPU      /proc/stat (Linux), os.cpus() cumulative times elsewhere
//   Memory   /proc/meminfo MemTotal/MemAvailable (Linux), os.totalmem/freemem elsewhere
//   Disk     fs.promises.statfs on the bb data directory's filesystem
//   Network  /proc/net/dev (Linux), `netstat -ibn` (BSD/macOS), `netstat -e` (Windows)
//   System   os.hostname/type/release/arch/uptime, /etc/os-release on Linux
import { execFile } from "node:child_process";
import { readFile, statfs } from "node:fs/promises";
import * as os from "node:os";

export type PlatformName = NodeJS.Platform;

export interface LoadAverage {
  one: number;
  five: number;
  fifteen: number;
}

export interface CpuMetric {
  /** Busy share of all logical CPUs over the last interval, 0–100. */
  utilizationPercent: number | null;
  /** Logical CPUs (hyperthreads included). */
  coreCount: number | null;
  model: string | null;
  loadAverage: LoadAverage | null;
}

export interface MemoryMetric {
  totalBytes: number | null;
  /** totalBytes - availableBytes, so used/total always matches utilizationPercent. */
  usedBytes: number | null;
  availableBytes: number | null;
  utilizationPercent: number | null;
}

export interface DiskMetric {
  /** The filesystem this measures, as an absolute path. */
  path: string;
  totalBytes: number | null;
  availableBytes: number | null;
  /** availableBytes / totalBytes * 100 — the share the free-space bar draws. */
  availablePercent: number | null;
}

export interface NetworkInterfaceMetric {
  name: string;
  kind: "physical" | "virtual";
  /** Link state when the platform reports it, null when it does not. */
  isUp: boolean | null;
  rxBytesPerSecond: number | null;
  txBytesPerSecond: number | null;
}

export type NetworkCountersSource =
  | "proc-net-dev"
  | "netstat-aggregate"
  | "netstat-names";

export interface NetworkMetric {
  interfaces: NetworkInterfaceMetric[];
  interfaceCount: number;
  /** Count of interfaces known to be up, null when the platform is unknown. */
  upCount: number | null;
  totalRxBytesPerSecond: number | null;
  totalTxBytesPerSecond: number | null;
  /** True when only a machine-wide counter exists (no per-interface rates). */
  aggregated: boolean;
  countersSource: NetworkCountersSource | null;
}

export interface SystemInfo {
  hostname: string;
  platform: string;
  /** os.type(), e.g. "Linux", "Darwin", "Windows_NT". */
  osType: string;
  distribution: string | null;
  kernel: string;
  architecture: string;
  uptimeSeconds: number;
}

export interface MetricsSample {
  at: string;
  cpu: CpuMetric;
  memory: MemoryMetric;
  disk: DiskMetric;
  network: NetworkMetric;
  system: SystemInfo;
  /** Why a metric is null, in plain words. Empty when everything resolved. */
  notes: string[];
}

export interface StatFsLike {
  bsize: number;
  blocks: number;
  bavail: number;
}

export interface CollectorOptions {
  /** Filesystem measured for disk space. */
  diskPath: string;
  platform?: PlatformName;
  /** Injectable for tests: file reads, helper commands, the clock, and statfs. */
  exec?: (command: string, args: readonly string[]) => Promise<string>;
  read?: (path: string) => Promise<string>;
  now?: () => number;
  statfs?: (path: string) => Promise<StatFsLike>;
}

/** Every external fact the collector reads, so tests can supply their own. */
interface Sources {
  exec: (command: string, args: readonly string[]) => Promise<string>;
  read: (path: string) => Promise<string>;
  now: () => number;
  statfs: (path: string) => Promise<StatFsLike>;
}

interface Counters {
  total: number;
  idle: number;
}

interface NetCounters {
  rx: number;
  tx: number;
}

interface NetReading {
  /** Per-interface cumulative byte counters, null when the platform has none. */
  interfaces: Map<string, NetCounters> | null;
  /** Machine-wide cumulative byte counters across non-loopback interfaces. */
  aggregate: NetCounters | null;
  /** Interface names the platform reports without byte counters. */
  names: string[] | null;
  source: NetworkCountersSource | null;
  note: string | null;
}

const VIRTUAL_INTERFACE =
  /^(veth|vnet|virbr|docker|br-|bridge|cni|flannel|kube|lxc|lo$|tap|tun|wg|zt|zerotier|tailscale|utun|awdl|llw|anpi|gif|stf|ipsec|ppp|slip|sit|loip|lo0$)/i;

function finite(value: number | undefined | null): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function percent(part: number, whole: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  return round(Math.min(100, Math.max(0, (part / whole) * 100)), 1);
}

async function defaultExec(
  command: string,
  args: readonly string[],
): Promise<string> {
  return await new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: 3_000, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error !== null) reject(error);
        else resolve(stdout);
      },
    );
  });
}

/** Read cumulative CPU jiffies, preferring the kernel aggregate on Linux. */
async function readCpuCounters(
  platform: PlatformName,
  sources: Sources,
): Promise<{ counters: Counters; source: "proc-stat" | "os-cpus" } | null> {
  if (platform === "linux") {
    try {
      const text = await sources.read("/proc/stat");
      const line = text.split("\n", 1)[0] ?? "";
      if (line.startsWith("cpu")) {
        const fields = line.trim().split(/\s+/).slice(1).map(Number);
        if (fields.length >= 5 && fields.every((n) => Number.isFinite(n))) {
          const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0] = fields;
          const irq = fields[5] ?? 0;
          const softirq = fields[6] ?? 0;
          const steal = fields[7] ?? 0;
          const total =
            user + nice + system + idle + iowait + irq + softirq + steal;
          if (total > 0) return { counters: { total, idle: idle + iowait }, source: "proc-stat" };
        }
      }
    } catch {
      // fall through to os.cpus()
    }
  }
  try {
    const cpus = os.cpus();
    let total = 0;
    let idle = 0;
    for (const cpu of cpus) {
      total +=
        cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
      idle += cpu.times.idle;
    }
    if (total > 0) return { counters: { total, idle }, source: "os-cpus" };
  } catch {
    // no CPU counters available
  }
  return null;
}

async function readMemory(
  platform: PlatformName,
  sources: Sources,
): Promise<{ totalBytes: number; availableBytes: number; exact: boolean }> {
  if (platform === "linux") {
    try {
      const text = await sources.read("/proc/meminfo");
      const values = new Map<string, number>();
      for (const line of text.split("\n")) {
        const match = /^(\w+):\s+(\d+)\s*kB$/u.exec(line);
        if (match !== null) values.set(match[1]!, Number(match[2]));
      }
      const total = finite(values.get("MemTotal"));
      if (total !== null && total > 0) {
        const available = finite(values.get("MemAvailable"));
        if (available !== null) return { totalBytes: total * 1024, availableBytes: available * 1024, exact: true };
        // Pre-3.14 kernels have no MemAvailable; approximate it the way `free` does.
        const reclaimable =
          (finite(values.get("MemFree")) ?? 0) +
          (finite(values.get("Buffers")) ?? 0) +
          (finite(values.get("Cached")) ?? 0) +
          (finite(values.get("SReclaimable")) ?? 0);
        return {
          totalBytes: total * 1024,
          availableBytes: Math.min(total, reclaimable) * 1024,
          exact: false,
        };
      }
    } catch {
      // fall through to os.totalmem/freemem
    }
  }
  return { totalBytes: os.totalmem(), availableBytes: os.freemem(), exact: false };
}

async function readDisk(
  diskPath: string,
  sources: Sources,
): Promise<{ totalBytes: number; availableBytes: number } | null> {
  try {
    const stat = await sources.statfs(diskPath);
    const bsize = finite(Number(stat.bsize));
    const blocks = finite(Number(stat.blocks));
    const availableBlocks = finite(Number(stat.bavail));
    if (bsize === null || blocks === null || availableBlocks === null) return null;
    const totalBytes = blocks * bsize;
    if (totalBytes <= 0) return null;
    return { totalBytes, availableBytes: availableBlocks * bsize };
  } catch {
    return null;
  }
}

export function parseProcNetDev(text: string): Map<string, NetCounters> {
  const result = new Map<string, NetCounters>();
  for (const line of text.split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim();
    if (name === "") continue;
    const fields = line.slice(colon + 1).trim().split(/\s+/).map(Number);
    if (fields.length < 9) continue;
    const rx = finite(fields[0]);
    const tx = finite(fields[8]);
    if (rx === null || tx === null) continue;
    result.set(name, { rx, tx });
  }
  return result;
}

/**
 * Interface names from BSD/macOS `netstat -ibn` link rows. That output carries
 * packet counts (Ipkts/Opkts), not byte counters, so it yields names only.
 */
export function parseNetstatLinkNames(text: string): string[] {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) return [];
  const header = (lines[0] ?? "").trim().split(/\s+/);
  const nameIndex = header.indexOf("Name");
  const networkIndex = header.indexOf("Network");
  if (nameIndex < 0 || networkIndex < 0) return [];
  const names = new Set<string>();
  for (const line of lines.slice(1)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length <= networkIndex) continue;
    if (!(fields[networkIndex] ?? "").startsWith("<Link")) continue;
    const name = (fields[nameIndex] ?? "").trim();
    if (name !== "") names.add(name);
  }
  return [...names];
}

/**
 * Windows `netstat -e` prints one "Datagrams … Bytes …" block per adapter.
 * Sum the inbound/outbound byte columns; values may use commas or scientific
 * notation ("1.23456E+10"), both of which Number() parses.
 */
export function parseNetstatAggregate(text: string): NetCounters | null {
  const lines = text.split("\n");
  let rx = 0;
  let tx = 0;
  let blocks = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const header = lines[index] ?? "";
    if (!/\bDatagrams\b/iu.test(header) || !/\bBytes\b/iu.test(header)) continue;
    const numbers: number[] = [];
    for (let next = index + 1; next < lines.length && numbers.length < 4; next += 1) {
      const row = (lines[next] ?? "").trim();
      if (row === "") break;
      for (const token of row.replace(/,/gu, "").split(/\s+/)) {
        const value = Number(token);
        if (Number.isFinite(value) && value >= 0) numbers.push(value);
      }
    }
    if (numbers.length === 2) {
      rx += numbers[0]!;
      tx += numbers[1]!;
      blocks += 1;
    } else if (numbers.length >= 4) {
      rx += numbers[1]!;
      tx += numbers[3]!;
      blocks += 1;
    }
  }
  return blocks > 0 ? { rx, tx } : null;
}

const BSD_PLATFORMS: readonly PlatformName[] = ["darwin", "freebsd", "openbsd", "netbsd"];

async function readNetworkCounters(
  platform: PlatformName,
  sources: Sources,
): Promise<NetReading> {
  if (platform === "linux") {
    try {
      const interfaces = parseProcNetDev(await sources.read("/proc/net/dev"));
      if (interfaces.size > 0) {
        return {
          interfaces,
          aggregate: sumCounters(interfaces, (name) => !isLoopbackName(name)),
          names: null,
          source: "proc-net-dev",
          note: null,
        };
      }
    } catch {
      // fall through to the unavailable result
    }
    return {
      interfaces: null,
      aggregate: null,
      names: null,
      source: null,
      note: "Network traffic is unavailable: /proc/net/dev could not be read.",
    };
  }
  if (BSD_PLATFORMS.includes(platform)) {
    try {
      const names = parseNetstatLinkNames(await sources.exec("netstat", ["-ibn"]));
      if (names.length > 0) {
        return {
          interfaces: null,
          aggregate: null,
          names,
          source: "netstat-names",
          note: "netstat on this platform reports packet counts, not byte counters, so RX/TX byte rates are not measured.",
        };
      }
    } catch {
      // fall through
    }
    return {
      interfaces: null,
      aggregate: null,
      names: null,
      source: null,
      note: "Network traffic is unavailable: `netstat -ibn` did not return interface statistics.",
    };
  }
  if (platform === "win32") {
    try {
      const aggregate = parseNetstatAggregate(await sources.exec("netstat", ["-e"]));
      if (aggregate !== null) {
        return {
          interfaces: null,
          aggregate,
          names: null,
          source: "netstat-aggregate",
          note: "netstat -e reports byte totals per adapter, so RX/TX are summed and not attributed to individual interfaces.",
        };
      }
    } catch {
      // fall through
    }
    return {
      interfaces: null,
      aggregate: null,
      names: null,
      source: null,
      note: "Network traffic is unavailable: `netstat -e` did not return interface statistics.",
    };
  }
  return {
    interfaces: null,
    aggregate: null,
    names: null,
    source: null,
    note: `Network traffic is not measured on ${platform}.`,
  };
}
function sumCounters(
  counters: Map<string, NetCounters>,
  include: (name: string) => boolean,
): NetCounters | null {
  let rx = 0;
  let tx = 0;
  let seen = false;
  for (const [name, value] of counters) {
    if (!include(name)) continue;
    rx += value.rx;
    tx += value.tx;
    seen = true;
  }
  return seen ? { rx, tx } : null;
}

export function isLoopbackName(name: string): boolean {
  return name === "lo" || name === "lo0" || /^loopback/i.test(name);
}

function interfaceNames(): string[] {
  return Object.keys(os.networkInterfaces()).sort();
}

export function classifyInterface(name: string): "physical" | "virtual" {
  return VIRTUAL_INTERFACE.test(name) ? "virtual" : "physical";
}

async function readInterfaceStates(
  platform: PlatformName,
  names: readonly string[],
  sources: Sources,
): Promise<Map<string, boolean> | null> {
  if (platform !== "linux") return null;
  const states = new Map<string, boolean>();
  let readAny = false;
  for (const name of names) {
    try {
      const state = (await sources.read(`/sys/class/net/${name}/operstate`)).trim();
      states.set(name, state === "up");
      readAny = true;
    } catch {
      // this interface exposes no operstate
    }
  }
  return readAny ? states : null;
}

async function readDistribution(
  platform: PlatformName,
  sources: Sources,
): Promise<string | null> {
  if (platform !== "linux") return null;
  try {
    const text = await sources.read("/etc/os-release");
    const match = /^PRETTY_NAME=(.*)$/mu.exec(text);
    if (match === null) return null;
    const value = (match[1] ?? "").trim().replace(/^"|"$/g, "");
    return value === "" ? null : value;
  } catch {
    return null;
  }
}

export interface MetricsCollector {
  readonly platform: PlatformName;
  readonly diskPath: string;
  /** Seed the counter baseline so the first collect() already reports rates. */
  prime(): Promise<void>;
  collect(): Promise<MetricsSample>;
}

async function defaultStatfs(path: string): Promise<StatFsLike> {
  const stat = await statfs(path);
  return { bsize: Number(stat.bsize), blocks: Number(stat.blocks), bavail: Number(stat.bavail) };
}

export function createMetricsCollector(options: CollectorOptions): MetricsCollector {
  const platform = options.platform ?? os.platform();
  const diskPath = options.diskPath;
  const sources: Sources = {
    exec: options.exec ?? defaultExec,
    read: options.read ?? ((path) => readFile(path, "utf8")),
    now: options.now ?? (() => Date.now()),
    statfs: options.statfs ?? defaultStatfs,
  };

  let prevCpu: { counters: Counters; source: "proc-stat" | "os-cpus"; atMs: number } | null = null;
  let prevNet: { interfaces: Map<string, NetCounters> | null; aggregate: NetCounters | null; atMs: number } | null = null;
  let distribution: Promise<string | null> | null = null;

  function rate(current: number | null, previous: number | null, elapsedSeconds: number): number | null {
    if (current === null || previous === null) return null;
    const delta = current - previous;
    // A counter that went backwards wrapped or was reset; report nothing rather than a bogus rate.
    if (delta < 0 || elapsedSeconds <= 0) return null;
    return round(delta / elapsedSeconds, 0);
  }

  async function collectCpu(notes: string[]): Promise<CpuMetric> {
    let coreCount: number | null = null;
    let model: string | null = null;
    try {
      const cpus = os.cpus();
      coreCount = cpus.length > 0 ? cpus.length : null;
      model = cpus[0]?.model?.trim() ?? null;
    } catch {
      notes.push("CPU model and core count are unavailable on this platform.");
    }

    const reading = await readCpuCounters(platform, sources);
    const atMs = sources.now();
    let utilizationPercent: number | null = null;
    if (reading === null) {
      notes.push("CPU utilization is unavailable: no cumulative CPU counters could be read.");
    } else {
      if (prevCpu !== null && prevCpu.source === reading.source) {
        const totalDelta = reading.counters.total - prevCpu.counters.total;
        const idleDelta = reading.counters.idle - prevCpu.counters.idle;
        if (totalDelta > 0 && idleDelta >= 0) {
          utilizationPercent = percent(totalDelta - idleDelta, totalDelta);
        } else {
          notes.push("CPU utilization is unavailable for this sample: the CPU counters went backwards.");
        }
      } else {
        notes.push("CPU utilization needs two readings, so the first sample has no percentage.");
      }
      prevCpu = { counters: reading.counters, source: reading.source, atMs };
    }

    let loadAverage: LoadAverage | null = null;
    if (platform === "win32") {
      notes.push("Load averages are not a Linux/UNIX metric on Windows, so they are not reported.");
    } else {
      try {
        const [one = 0, five = 0, fifteen = 0] = os.loadavg();
        loadAverage = { one: round(one, 2), five: round(five, 2), fifteen: round(fifteen, 2) };
      } catch {
        notes.push("Load averages are unavailable on this platform.");
      }
    }
    return { utilizationPercent, coreCount, model, loadAverage };
  }

  async function collectMemory(notes: string[]): Promise<MemoryMetric> {
    try {
      const { totalBytes, availableBytes, exact } = await readMemory(platform, sources);
      const available = Math.min(totalBytes, Math.max(0, availableBytes));
      const usedBytes = totalBytes - available;
      if (!exact) {
        notes.push(
          platform === "linux"
            ? "Memory availability comes from os.freemem() because /proc/meminfo was unreadable, so it is an approximation."
            : "Memory availability comes from the platform's free-memory reading rather than a kernel MemAvailable figure.",
        );
      }
      return {
        totalBytes,
        usedBytes: Math.max(0, usedBytes),
        availableBytes: available,
        utilizationPercent: percent(usedBytes, totalBytes),
      };
    } catch {
      notes.push("Memory is unavailable: no memory reading is available on this platform.");
      return { totalBytes: null, usedBytes: null, availableBytes: null, utilizationPercent: null };
    }
  }

  async function collectDisk(notes: string[]): Promise<DiskMetric> {
    const reading = await readDisk(diskPath, sources);
    if (reading === null) {
      notes.push(`Disk is unavailable: the filesystem holding ${diskPath} could not be read.`);
      return { path: diskPath, totalBytes: null, availableBytes: null, availablePercent: null };
    }
    return {
      path: diskPath,
      totalBytes: reading.totalBytes,
      availableBytes: Math.min(reading.totalBytes, Math.max(0, reading.availableBytes)),
      availablePercent: percent(reading.availableBytes, reading.totalBytes),
    };
  }

  async function collectNetwork(notes: string[]): Promise<NetworkMetric> {
    const reading = await readNetworkCounters(platform, sources);
    const atMs = sources.now();
    if (reading.note !== null) notes.push(reading.note);

    // Prefer the names the counters came from, so an interface is never listed
    // with rates it was not measured for.
    const listed = (reading.interfaces !== null
      ? [...reading.interfaces.keys()]
      : reading.names !== null
        ? reading.names
        : interfaceNames()
    )
      .sort()
      .filter((name) => !isLoopbackName(name));
    const states = await readInterfaceStates(platform, listed, sources);
    const counters = reading.interfaces;

    const interfaces: NetworkInterfaceMetric[] = listed.map((entry) => {
      const current = counters?.get(entry) ?? null;
      const previous = prevNet?.interfaces?.get(entry) ?? null;
      const elapsed = prevNet === null ? 0 : (atMs - prevNet.atMs) / 1000;
      return {
        name: entry,
        kind: classifyInterface(entry),
        isUp: states !== null ? (states.get(entry) ?? null) : null,
        rxBytesPerSecond: reading.interfaces === null ? null : rate(current?.rx ?? null, previous?.rx ?? null, elapsed),
        txBytesPerSecond: reading.interfaces === null ? null : rate(current?.tx ?? null, previous?.tx ?? null, elapsed),
      };
    });

    const elapsed = prevNet === null ? 0 : (atMs - prevNet.atMs) / 1000;
    const totalRx = rate(reading.aggregate?.rx ?? null, prevNet?.aggregate?.rx ?? null, elapsed);
    const totalTx = rate(reading.aggregate?.tx ?? null, prevNet?.aggregate?.tx ?? null, elapsed);

    prevNet = { interfaces: reading.interfaces, aggregate: reading.aggregate, atMs };

    const upCount = interfaces.some((entry) => entry.isUp !== null)
      ? interfaces.filter((entry) => entry.isUp === true).length
      : null;

    return {
      interfaces,
      interfaceCount: interfaces.length,
      upCount,
      totalRxBytesPerSecond: totalRx,
      totalTxBytesPerSecond: totalTx,
      aggregated: reading.interfaces === null && reading.aggregate !== null,
      countersSource: reading.source,
    };
  }

  async function collectSystem(): Promise<SystemInfo> {
    if (distribution === null) distribution = readDistribution(platform, sources);
    return {
      hostname: os.hostname(),
      platform,
      osType: os.type(),
      distribution: await distribution,
      kernel: os.release(),
      architecture: os.arch(),
      uptimeSeconds: Math.max(0, Math.round(os.uptime())),
    };
  }

  async function collect(): Promise<MetricsSample> {
    const notes: string[] = [];
    const [cpu, memory, disk, network, system] = await Promise.all([
      collectCpu(notes),
      collectMemory(notes),
      collectDisk(notes),
      collectNetwork(notes),
      collectSystem(),
    ]);
    return { at: new Date(sources.now()).toISOString(), cpu, memory, disk, network, system, notes };
  }

  async function prime(): Promise<void> {
    const reading = await readCpuCounters(platform, sources);
    if (reading !== null) prevCpu = { ...reading, atMs: sources.now() };
    const network = await readNetworkCounters(platform, sources);
    prevNet = { interfaces: network.interfaces, aggregate: network.aggregate, atMs: sources.now() };
  }

  return { platform, diskPath, prime, collect };
}
