# bb-plugin-system-monitor-graphs

A BB plugin that shows the host's live system metrics — CPU, memory, disk,
network, and system facts — in a compact card dashboard in the left sidebar.

- `server.ts` — the backend: one `bb.background.service` poll loop that samples
  the machine, keeps a bounded in-memory history, publishes a realtime signal
  after each sample, and serves one RPC read (`snapshot`).
- `metrics.ts` — the collector. Pure Node with injectable sources, so it runs
  standalone and is unit-tested without a BB server.
- `app.tsx` — the frontend: a **System Monitor** nav panel page built from
  `components/system-monitor/*` (cards, bars, hand-drawn SVG sparklines).
- `lib/` — `format.ts` (display strings), `chart.ts` (sparkline geometry),
  `channels.ts` (the realtime channel name shared by server and page).
- `tests/` — `node --test` suites for the collector, formatters, chart math,
  and the server entry (against `createFakePluginHost`).

## Where each number comes from

Nothing is estimated. If a reading is unavailable, the card shows `—` and the
page lists why.

| Metric | Source |
| --- | --- |
| CPU utilization | `/proc/stat` aggregate jiffies (falls back to `os.cpus()`) |
| Cores, model | `os.cpus()` |
| Load averages | `os.loadavg()` |
| Memory | `/proc/meminfo` (`MemAvailable`; approximated like `free` on kernels < 3.14) |
| Disk | `fs.statfs` on the filesystem holding bb's data dir |
| Network RX/TX | `/proc/net/dev` per-interface byte counters (Linux), `netstat -e` adapter totals (Windows) |
| Interfaces, link state | `os.networkInterfaces()`, `/sys/class/net/<name>/operstate` |
| Hostname, OS, kernel, uptime | `os.hostname`, `os.type/release/machine`, `os.uptime()`, `/etc/os-release` (Linux) |

A sample where a counter moved backwards (reset or wrap) yields `null` for that
rate rather than a bogus value, and nulls break a sparkline instead of drawing
a false valley.

## Install and run

```
npm install
bb plugin install .
```

Then open **System Monitor** in the left sidebar. Rebuild and reload after edits:

```
bb plugin build && bb plugin reload system-monitor-graphs
bb plugin dev          # watch sources, rebuild, reload on save
```

### Move it to another bb instance

Three routes, verified against a clean copy:

```sh
# 1. Unpacked directory (works offline once node_modules is there)
cd bb-plugin-system-monitor-graphs && npm install --omit=dev
bb plugin install path:/abs/path/to/bb-plugin-system-monitor-graphs --yes

# 2. Git repository: bb clones it, npm-installs prod deps with its own npm, builds
git tag v0.1.0 && git push <remote> main v0.1.0
bb plugin install git:https://github.com/amarseillaise/bb-plugin-system-monitor-graphs.git@v0.1.0

# 3. npm publish, then
bb plugin install npm:bb-plugin-system-monitor-graphs@^0.1.0
```

A path install compiles from `bb.server`/`bb.app` and bundles `dependencies`
from the plugin's own `node_modules`, so step 1 is required before it; a git
install does that install itself. Both need bb's esbuild/Tailwind toolchain,
downloaded once per machine into `<dataDir>/plugins/toolchain-*`. An npm
install instead loads the published `dist/` bundles and needs no build.

`engines.bb` / `engines.bbPluginSdk` are checked on git and npm installs, so an
instance older than `bb >=0.49` / SDK `>=0.6.132` refuses the plugin instead of
running a build that cannot load.

## Configure

```
bb plugin config system-monitor-graphs
bb plugin config system-monitor-graphs set pollIntervalMs 5000
bb plugin config system-monitor-graphs set historyLimit 240
bb plugin reload system-monitor
```

`pollIntervalMs` (1000–60000) is how often the poll loop samples;
`historyLimit` (20–600) is how many samples the charts keep.

## Inspect from a terminal

The page is the only UI, but the same read is available to you or an agent:

```
bb plugin rpc call system-monitor snapshot
bb plugin logs system-monitor
```

## Test

```
npm run typecheck
npm test
```

`metrics.ts` takes injected `read`/`exec`/`statfs`/`now` sources, so its tests
drive it with fixture files and a fixed clock and assert exact arithmetic (CPU
busy share, `used = total - available`, network rate deltas).

## Manifest and build notes

`package.json` is the manifest: `bb.server` (`./server.ts`), `bb.app`
(`./app.tsx`), `bb.name`, `bb.description`, `bb.branding.icon`
(`./assets/icon.svg`), and `engines.bb` / `engines.bbPluginSdk` floors.

## Icons

bb's built-in icon vocabulary has no CPU, memory, disk, network, or monitor
mark — a name like `MemoryStick` silently falls back to `Zap` — so the plugin
draws its own. `lib/glyphs.ts` is the single source of truth: shape data on a
24×24 grid, 2-unit stroke, rounded joins, no fill.

- `assets/icon.svg` (serialized from the `monitor` art) is `bb.branding.icon`.
  bb hashes it and paints it as a CSS mask, so its shape takes the surrounding
  text color and its own colors are ignored.
- `components/system-monitor/glyphs.tsx` renders the same shape data as React
  components and `app.experimental_icons.register()` adds them as
  `system-monitor-graphs/monitor`, `/cpu`, `/memory`, `/disk`, `/network`. Registered
  names outrank plugin branding in navigation and panel headers, and every card
  header asks for its own glyph. `tests/glyphs.test.ts` compares the file on disk
  with the serialized art and re-runs bb's SVG shape rules, so the sidebar mark
  and the page cannot drift apart.

To redraw a glyph, edit its shapes in `lib/glyphs.ts`, then regenerate the
asset:

```
node --experimental-strip-types --input-type=module -e '
  import { writeFileSync } from "node:fs";
  import { GLYPH_ART, serializeGlyphSvg } from "./lib/glyphs.ts";
  writeFileSync("assets/icon.svg", serializeGlyphSvg(GLYPH_ART.monitor));
' && bb plugin reload system-monitor
```

`dependencies` lists only what bb does not provide and the build must inline
(`zod`, `@radix-ui/react-slot`). React, `@get-bb/plugin-sdk/app`, the radix
portal primitives, `sonner`, `clsx`, `tailwind-merge`, and
`class-variance-authority` are shimmed by the BB app at runtime and are declared
in `devDependencies` only, so no second copy is bundled. `components/ui/` is
vendored scaffold source you own; charts are drawn from `lib/chart.ts` with
`currentColor` so they pick up host theme tokens (`text-primary`,
`text-success`, `text-destructive`).

`bb plugin build` writes `dist/server.js` + `server.meta.json` and
`dist/app.js` / `dist/app.css` / `app.meta.json` (which lists the shimmed
`runtimeSlots`). Path and git installs rebuild these at install time and
replace a committed `dist/`, so `dist/` only has to ship for an npm publish.

The SDK surface is pinned in `devDependencies`; `bb plugin types` syncs it to
the running BB, and `bb plugin types --check` fails CI when it drifts. Exact
signatures live in `node_modules/@get-bb/plugin-sdk/bundled-types/`.
