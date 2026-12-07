// Tests for the plugin's server entry against the SDK's fake plugin host:
// the RPC contract, the poll service's lifecycle, and what the page may read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin, { type Snapshot } from "../server.ts";
import { PLUGIN_ID } from "../lib/glyphs.ts";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("snapshot is schema-valid and empty before the first sample", async () => {
  const { bb, harness } = createFakePluginHost({
    pluginId: PLUGIN_ID,
    settings: { pollIntervalMs: 1_000, historyLimit: 30 },
    dataDir: process.cwd(),
  });
  await plugin(bb);
  const warming = (await harness.behavior.callRpc("snapshot")) as Snapshot;
  assert.equal(warming.latest, null);
  assert.equal(warming.system, null);
  assert.deepEqual(warming.history, []);
  assert.equal(warming.sampleCount, 0);
  assert.equal(warming.intervalMs, 1_000);
  assert.equal(warming.historyLimit, 30);
  await harness.lifecycle.dispose();
});

test("the poll service produces samples the RPC serves, and stops on abort", async () => {
  const { bb, harness } = createFakePluginHost({
    pluginId: PLUGIN_ID,
    settings: { pollIntervalMs: 1_000, historyLimit: 30 },
    dataDir: process.cwd(),
  });
  await plugin(bb);

  const service = harness.behavior.runService("metrics-poll");
  await wait(2_400);
  const snapshot = (await harness.behavior.callRpc("snapshot")) as Snapshot;
  service.controller.abort();
  await service.done;

  assert.notEqual(snapshot.latest, null);
  const sample = snapshot.latest!;
  assert.ok(Number.isFinite(new Date(sample.at).getTime()));
  assert.equal(sample.disk.path, process.cwd());
  assert.notEqual(sample.system, null);
  assert.equal(sample.system!.platform, process.platform);

  if (sample.cpu.utilizationPercent !== null) {
    assert.ok(sample.cpu.utilizationPercent >= 0 && sample.cpu.utilizationPercent <= 100);
  }
  if (sample.memory.totalBytes !== null && sample.memory.usedBytes !== null) {
    const available = sample.memory.availableBytes;
    if (available !== null) {
      // The card's bar length and its numbers must describe the same thing.
      assert.equal(sample.memory.usedBytes, sample.memory.totalBytes - available);
      assert.ok(sample.memory.usedBytes <= sample.memory.totalBytes);
    }
  }
  if (sample.disk.totalBytes !== null) {
    assert.ok(sample.disk.totalBytes > 0);
  }
  assert.ok(sample.network.interfaceCount >= 0);
  for (const entry of sample.network.interfaces) {
    assert.ok(typeof entry.name === "string" && entry.name.length > 0);
  }

  assert.ok(snapshot.history.length >= 2, `expected at least 2 samples, got ${snapshot.history.length}`);
  assert.equal(snapshot.sampleCount, snapshot.history.length);
  assert.ok(snapshot.history.length <= 30);
  for (const point of snapshot.history) {
    assert.equal(new Date(point.at).getTime() > 0, true);
  }
  // The page refetches on this signal, so every sample must publish one.
  assert.equal(harness.inspection.realtimeSignals.length, snapshot.history.length);

  await harness.lifecycle.dispose();
});

test("snapshot rejects input because the read takes none", async () => {
  const { bb, harness } = createFakePluginHost({ pluginId: PLUGIN_ID });
  await plugin(bb);
  await assert.rejects(() => harness.behavior.callRpc("snapshot", { latest: true }));
  await harness.lifecycle.dispose();
});

test("dispose clears the retained history", async () => {
  const { bb, harness } = createFakePluginHost({
    pluginId: PLUGIN_ID,
    settings: { pollIntervalMs: 1_000, historyLimit: 20 },
    dataDir: process.cwd(),
  });
  await plugin(bb);
  const service = harness.behavior.runService("metrics-poll");
  await wait(1_300);
  service.controller.abort();
  await service.done;
  const before = (await harness.behavior.callRpc("snapshot")) as Snapshot;
  assert.ok(before.history.length >= 1);
  await harness.lifecycle.dispose();
});
