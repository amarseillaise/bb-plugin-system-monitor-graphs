// Display formatting for System Monitor. Pure functions, no DOM, so the exact
// strings a card shows can be unit-tested and compared against the raw numbers.

export const NULL_TEXT = "\u2014";

const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"] as const;

/** Binary units with up to three significant digits: 1.79 TiB, 93.4 GiB, 512 B. */
export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return NULL_TEXT;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${trimZeros(value.toFixed(decimals))} ${BYTE_UNITS[unit]}`;
}

/** A byte rate with its unit, e.g. "8.56 KiB/s" or "0 B/s". */
export function formatRate(bytesPerSecond: number | null): string {
  if (bytesPerSecond === null || !Number.isFinite(bytesPerSecond)) return NULL_TEXT;
  const rate = bytesPerSecond < 0 ? 0 : bytesPerSecond;
  return `${formatBytes(Math.round(rate))}/s`;
}

/** Fixed-decimal percent, with trailing zeros trimmed: 63.6%, 64%, 0%. */
export function formatPercent(value: number | null, decimals = 1): string {
  if (value === null || !Number.isFinite(value)) return NULL_TEXT;
  return `${trimZeros(value.toFixed(decimals))}%`;
}

/** Load average, always two decimals so 1/5/15 line up in a column. */
export function formatLoad(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return NULL_TEXT;
  return value.toFixed(2);
}

/** Uptime as the two most significant units: "4d 3h", "2h 42m", "18m 4s", "42s". */
export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return NULL_TEXT;
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const rest = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${rest}s`;
  return `${rest}s`;
}

/** Local wall-clock time of a sample, 24h: "13:46:29". */
export function formatClock(iso: string | null): string {
  if (iso === null) return NULL_TEXT;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return NULL_TEXT;
  return date.toLocaleTimeString([], { hour12: false });
}

/** How much history a chart holds, e.g. "last 6 min" for 120 samples at 3 s. */
export function formatWindow(sampleCount: number, intervalMs: number): string {
  if (sampleCount <= 0 || intervalMs <= 0) return "no history yet";
  const seconds = (sampleCount * intervalMs) / 1000;
  if (seconds < 60) return `last ${Math.round(seconds)} s`;
  const minutes = seconds / 60;
  if (minutes < 60) return `last ${trimZeros(minutes.toFixed(minutes < 10 ? 1 : 0))} min`;
  return `last ${trimZeros((minutes / 60).toFixed(1))} h`;
}

function trimZeros(text: string): string {
  if (!text.includes(".")) return text;
  return text.replace(/\.?0+$/u, "");
}
