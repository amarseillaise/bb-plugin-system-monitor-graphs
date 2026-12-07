// Unit tests for the metric collector, run with `npm test` (node --test).
//
// The collector is driven with fixture files and a fixed clock, so every
// assertion checks arithmetic that the plugin reports verbatim to the UI.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyInterface,
  createMetricsCollector,
  isLoopbackName,
  parseNetstatAggregate,
  parseNetstatLinkNames,
  parseProcNetDev,
  type MetricsSample,
} from "../metrics.ts";

interface Fixture {
  now: { t: number };
  files: Map<string, string>;
  netstat?: (command: string, args: readonly string[]) => Promise<string>;
  statfs?: { bsize: number; blocks: number; bavail: number };
}

function makeFixture(initial: {
  t?: number;
  files: Record<string, string>;
  statfs?: { bsize: number; blocks: number; bavail: number };
}): Fixture {
  return {
    now: { t: initial.t ?? 1_000 },
    files: new Map(Object.entries(initial.files)),
    statfs: initial.statfs ?? { bsize: 4_096, blocks: 1_000, bavail: 250 },
  };
}

function collectorFrom(
  fixture: Fixture,
  platform: "linux" | "darwin" | "win32",
) {
  return createMetricsCollector({
    diskPath: "/var/lib/bb",
    platform,
    now: () => fixture.now.t,
    read: async (path) => {
      const value = fixture.files.get(path);
      if (value === undefined) throw new Error(`fixture has no ${path}`);
      return value;
    },
    exec: async (command, args) => {
      if (fixture.netstat === undefined) throw new Error(`fixture has no ${command}`);
      return await fixture.netstat(command, args);
    },
    statfs: async () => fixture.statfs!,
  });
}

function cpuLine(user: number, idle: number): string {
  return `cpu  ${user} 0 0 ${idle} 0 0 0 0 0 0\n`;
}

const MEMINFO = "MemTotal:       1000 kB\nMemFree:         200 kB\nMemAvailable:    250 kB\n";

const NETDEV_V1 = [
  "Inter-|   Receive                                                |  Transmit",
  " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed",
  "    lo:  100000    100    0    0    0     0          0         0   100000    100    0    0    0     0       0        0",
  "  eth0:  200000    200    0    0    0     0          0         0   300000    300    0    0    0     0       0        0",
].join("\n");

const NETDEV_V2 = [
  "Inter-|   Receive                                                |  Transmit",
  " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed",
  "    lo:  100000    100    0    0    0     0          0         0   100000    100    0    0    0     0       0        0",
  "  eth0:  250000    250    0    0    0     0          0         0   330000    330    0    0    0     0       0        0",
].join("\n");

test("CPU utilization is the busy share of jiffies between two readings", async () => {
  const fixture = makeFixture({
    files: { "/proc/stat": cpuLine(100, 1_000), "/proc/meminfo": MEMINFO },
  });
  const collector = collectorFrom(fixture, "linux");
  await collector.prime();

  fixture.now.t = 2_000;
  fixture.files.set("/proc/stat", cpuLine(200, 1_000));
  const busy = await collector.collect();
  assert.equal(busy.cpu.utilizationPercent, 100);

  fixture.now.t = 3_000;
  fixture.files.set("/proc/stat", cpuLine(200, 1_100));
  const idle = await collector.collect();
  assert.equal(idle.cpu.utilizationPercent, 0);

  fixture.now.t = 4_000;
  fixture.files.set("/proc/stat", cpuLine(250, 1_150));
  const half = await collector.collect();
  assert.equal(half.cpu.utilizationPercent, 50);
});

test("CPU utilization is null, not guessed, before a baseline exists", async () => {
  const fixture = makeFixture({ files: { "/proc/stat": cpuLine(100, 1_000), "/proc/meminfo": MEMINFO } });
  const collector = collectorFrom(fixture, "linux");
  const first = await collector.collect();
  assert.equal(first.cpu.utilizationPercent, null);
  assert.ok(first.notes.some((note) => note.includes("CPU utilization")));
});

test("CPU utilization is dropped when the counters move backwards", async () => {
  const fixture = makeFixture({ files: { "/proc/stat": cpuLine(1_000, 1_000), "/proc/meminfo": MEMINFO } });
  const collector = collectorFrom(fixture, "linux");
  await collector.prime();
  fixture.now.t = 2_000;
  fixture.files.set("/proc/stat", cpuLine(100, 100));
  const sample = await collector.collect();
  assert.equal(sample.cpu.utilizationPercent, null);
  assert.ok(sample.notes.some((note) => note.includes("went backwards")));
});

test("memory reports used as total minus available, matching its percentage", async () => {
  const fixture = makeFixture({ files: { "/proc/stat": cpuLine(1, 1), "/proc/meminfo": MEMINFO } });
  const collector = collectorFrom(fixture, "linux");
  const sample = await collector.collect();
  const memory = sample.memory;
  assert.equal(memory.totalBytes, 1_024_000);
  assert.equal(memory.availableBytes, 256_000);
  assert.equal(memory.usedBytes, memory.totalBytes - memory.availableBytes);
  assert.equal(memory.utilizationPercent, 75);
  assert.ok(!sample.notes.some((note) => note.includes("Memory")));
});

test("disk total and available come from statfs blocks and block size", async () => {
  const fixture = makeFixture({
    files: { "/proc/stat": cpuLine(1, 1), "/proc/meminfo": MEMINFO },
    statfs: { bsize: 4_096, blocks: 1_000, bavail: 250 },
  });
  const collector = collectorFrom(fixture, "linux");
  const sample = await collector.collect();
  assert.equal(sample.disk.totalBytes, 4_096_000);
  assert.equal(sample.disk.availableBytes, 1_024_000);
  assert.equal(sample.disk.availablePercent, 25);
  assert.equal(sample.disk.path, "/var/lib/bb");
  assert.ok(!sample.notes.some((note) => note.includes("Disk")));
});

test("network rates are counter deltas, and loopback is excluded", async () => {
  const fixture = makeFixture({
    files: {
      "/proc/stat": cpuLine(1, 1),
      "/proc/meminfo": MEMINFO,
      "/proc/net/dev": NETDEV_V1,
      "/sys/class/net/eth0/operstate": "up\n",
    },
  });
  const collector = collectorFrom(fixture, "linux");
  await collector.prime();

  fixture.now.t = 2_000;
  fixture.files.set("/proc/net/dev", NETDEV_V2);
  const sample = await collector.collect();
  const network = sample.network;
  assert.deepEqual(
    network.interfaces.map((entry) => entry.name),
    ["eth0"],
  );
  assert.equal(network.interfaceCount, 1);
  assert.equal(network.upCount, 1);
  assert.equal(network.interfaces[0]?.rxBytesPerSecond, 50_000);
  assert.equal(network.interfaces[0]?.txBytesPerSecond, 30_000);
  assert.equal(network.totalRxBytesPerSecond, 50_000);
  assert.equal(network.totalTxBytesPerSecond, 30_000);
  assert.equal(network.aggregated, false);
  assert.equal(network.countersSource, "proc-net-dev");
});

test("network rates are zero when counters did not move, not null", async () => {
  const fixture = makeFixture({
    files: {
      "/proc/stat": cpuLine(1, 1),
      "/proc/meminfo": MEMINFO,
      "/proc/net/dev": NETDEV_V1,
      "/sys/class/net/eth0/operstate": "down\n",
    },
  });
  const collector = collectorFrom(fixture, "linux");
  await collector.prime();
  fixture.now.t = 4_000;
  const sample = await collector.collect();
  assert.equal(sample.network.totalRxBytesPerSecond, 0);
  assert.equal(sample.network.totalTxBytesPerSecond, 0);
  assert.equal(sample.network.upCount, 0);
});

test("BSD-family netstat yields interface names but never invented byte rates", async () => {
  const macNetstat = [
    "Name       Mtu   Network       Address            Ipkts Ierrs     Opkts Oerrs  Coll",
    "lo0        16384 <Link#1>                        1234567     0   1234567     0     0",
    "en0         1500  <Link#4>   00:11:22:33:44:55   1234567     0   2222222     0     0",
  ].join("\n");
  const fixture = makeFixture({
    files: { "/proc/stat": cpuLine(1, 1), "/proc/meminfo": MEMINFO },
  });
  fixture.netstat = async () => macNetstat;
  const collector = collectorFrom(fixture, "darwin");
  const sample = await collector.collect();
  assert.equal(sample.network.countersSource, "netstat-names");
  assert.equal(sample.network.totalRxBytesPerSecond, null);
  assert.equal(sample.network.totalTxBytesPerSecond, null);
  assert.deepEqual(
    sample.network.interfaces.map((entry) => entry.name),
    ["en0"],
  );
  assert.ok(sample.notes.some((note) => note.includes("byte counters")));
});

function netstatE(firstRx: string, firstTx: string, secondRx: string, secondTx: string): string {
  return [
    "Ethernet adapter Ethernet:",
    "",
    "Interface Statistics                            Inbound               Outbound",
    "                                        Datagrams       Bytes   Datagrams       Bytes",
    `                                        100      ${firstRx}       200       ${firstTx}`,
    "",
    "Wi-Fi:",
    "",
    "Interface Statistics                            Inbound               Outbound",
    "                                        Datagrams       Bytes   Datagrams       Bytes",
    `                                        1,000      ${secondRx}       2,000       ${secondTx}`,
  ].join("\n");
}

test("Windows netstat byte totals are summed across adapters and differenced", async () => {
  const fixture = makeFixture({ files: { "/proc/stat": cpuLine(1, 1), "/proc/meminfo": MEMINFO } });
  fixture.netstat = async () => netstatE("1000000", "2000000", "1,000", "4,000");
  const collector = collectorFrom(fixture, "win32");
  await collector.prime();
  fixture.now.t = 3_000;
  fixture.netstat = async () => netstatE("2000000", "4000000", "2,000", "8,000");
  const sample = await collector.collect();
  assert.equal(sample.network.countersSource, "netstat-aggregate");
  assert.equal(sample.network.aggregated, true);
  // (2_000_000 + 2_000) - (1_000_000 + 1_000) = 1_001_000 bytes over 2 s.
  assert.equal(sample.network.totalRxBytesPerSecond, 500_500);
  assert.equal(sample.network.totalTxBytesPerSecond, 1_002_000);
  assert.equal(sample.cpu.loadAverage, null);
});

test("parseNetstatAggregate sums byte columns and accepts scientific notation", () => {
  assert.deepEqual(
    parseNetstatAggregate(
      [
        "Interface Statistics                 Inbound        Outbound",
        "                             Datagrams   Bytes   Datagrams   Bytes",
        "                             100   1.5E+06     200   2.5E+06",
      ].join("\n"),
    ),
    { rx: 1_500_000, tx: 2_500_000 },
  );
});

test("parseProcNetDev reads the byte columns of each interface line", () => {
  const counters = parseProcNetDev(NETDEV_V1);
  assert.equal(counters.get("eth0")?.rx, 200_000);
  assert.equal(counters.get("eth0")?.tx, 300_000);
  assert.equal(counters.get("lo")?.rx, 100_000);
  assert.equal(counters.size, 2);
});

test("parseNetstatLinkNames keeps only link rows", () => {
  const names = parseNetstatLinkNames(
    [
      "Name  Mtu   Network       Address   Ipkts Ierrs Opkts Oerrs Coll",
      "lo0   16384 <Link#1>                1         0     1     0   0",
      "en0    1500  <Link#4>  00:11:22     2         0     2     0   0",
      "en0    1500  fe80::1%en0            3         0     3     0   0",
    ].join("\n"),
  );
  assert.deepEqual(names, ["lo0", "en0"]);
});

test("parseNetstatAggregate returns null when no statistics block exists", () => {
  assert.equal(parseNetstatAggregate("Active Interfaces\nno statistics here"), null);
});

test("interface classification and loopback filtering", () => {
  assert.equal(classifyInterface("docker0"), "virtual");
  assert.equal(classifyInterface("veth1234"), "virtual");
  assert.equal(classifyInterface("enp16s0"), "physical");
  assert.equal(isLoopbackName("lo"), true);
  assert.equal(isLoopbackName("lo0"), true);
  assert.equal(isLoopbackName("eth0"), false);
});

test("samples are timestamped from the injected clock", async () => {
  const fixture = makeFixture({ t: 1_700_000_000_000, files: { "/proc/stat": cpuLine(1, 1), "/proc/meminfo": MEMINFO } });
  const collector = collectorFrom(fixture, "linux");
  const sample: MetricsSample = await collector.collect();
  assert.equal(sample.at, new Date(1_700_000_000_000).toISOString());
});
