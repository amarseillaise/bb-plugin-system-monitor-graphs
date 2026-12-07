Five cards in one sidebar page: CPU utilization with load averages and core
count, memory in use, free space on the filesystem bb keeps its data on, RX and
TX on every network interface, and host facts such as uptime and distribution.
Each card carries its own sparkline, so a spike stays visible after it passes.

## What you get

- A **System Monitor Graphs** page in the left sidebar, live to within one poll.
- Bars, percentages, and byte figures taken from the same reading, so a bar's
  length always matches the number beside it.
- Settings for the poll interval (1–60 s) and how much history the charts keep
  (20–600 samples).

## Where the numbers come from

Every value is read from the host's own kernel interfaces: `/proc/stat` for CPU
time, `/proc/meminfo` for memory, `fs.statfs` for the filesystem holding bb's
data, `/proc/net/dev` for per-interface byte counters, and `os.loadavg`,
`os.cpus`, and `os.networkInterfaces` for the rest. On macOS and the BSDs,
where `netstat` publishes packet counts rather than byte counters, RX/TX show
as unavailable instead of an estimate; on Windows they come from `netstat -e`
adapter totals. A metric that could not be measured renders as an em dash with
a note saying why.

## Privacy

Nothing is stored, uploaded, or exported. Samples live in memory only for the
chart window and are gone when the plugin reloads.
