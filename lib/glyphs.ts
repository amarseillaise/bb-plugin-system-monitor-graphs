// One source of truth for the plugin's artwork.
//
// The same shape data draws the registered app glyphs (`components/system-monitor/glyphs.tsx`,
// used by the cards and the sidebar) and serializes to `assets/icon.svg`, the
// manifest branding icon that bb paints as a CSS mask. `tests/glyphs.test.ts`
// compares the serialized art with the file on disk, so the two can never drift
// into different-looking monitors.
//
// Everything is drawn on a 24×24 grid with a 2-unit stroke, rounded joins, and
// no fill, which stays legible from 14 px (sidebar rows) to 40 px (cards).

export type GlyphShape =
  | { kind: "rect"; x: number; y: number; width: number; height: number; rx?: number }
  | { kind: "path"; d: string }
  | { kind: "circle"; cx: number; cy: number; r: number };

export interface GlyphArt {
  /** Accessible name for the mark. */
  label: string;
  shapes: readonly GlyphShape[];
}

export const VIEWBOX = "0 0 24 24";
export const STROKE_WIDTH = 2;

/** Number formatting for the serialized asset: short, stable, no exponent. */
function num(value: number): string {
  return String(Number(value.toFixed(3)));
}

function shapeAttributes(shape: GlyphShape): string {
  switch (shape.kind) {
    case "rect":
      return [
        `x="${num(shape.x)}"`,
        `y="${num(shape.y)}"`,
        `width="${num(shape.width)}"`,
        `height="${num(shape.height)}"`,
        shape.rx === undefined ? "" : `rx="${num(shape.rx)}"`,
      ]
        .filter(Boolean)
        .join(" ");
    case "path":
      return `d="${shape.d}"`;
    case "circle":
      return `cx="${num(shape.cx)}" cy="${num(shape.cy)}" r="${num(shape.r)}"`;
  }
}

function shapeElement(shape: GlyphShape): string {
  return `<${shape.kind} ${shapeAttributes(shape)} />`;
}

/** The standalone `.svg` bb serves for a plugin's branding icon. */
export function serializeGlyphSvg(art: GlyphArt, size = 24): string {
  const body = art.shapes.map(shapeElement).join("\n  ");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VIEWBOX}" width="${size}" height="${size}"`,
    `     fill="none" stroke="currentColor" stroke-width="${STROKE_WIDTH}" stroke-linecap="round" stroke-linejoin="round">`,
    `  ${body}`,
    `</svg>`,
    "",
  ].join("\n");
}

/** A display under a live pulse, on a stand: this plugin's mark. */
const monitor: GlyphArt = {
  label: "System monitor",
  shapes: [
    { kind: "rect", x: 2.5, y: 3.5, width: 19, height: 12.5, rx: 2.5 },
    { kind: "path", d: "M5 10h2.5l2-3.5 2.5 7 2-4 1.5 1H19" },
    { kind: "path", d: "M12 16v3.5" },
    { kind: "path", d: "M8 19.5h8" },
  ],
};

/** A chip with a core inside and legs on every side. */
const cpu: GlyphArt = {
  label: "CPU",
  shapes: [
    { kind: "rect", x: 7, y: 7, width: 10, height: 10, rx: 2 },
    { kind: "rect", x: 10, y: 10, width: 4, height: 4, rx: 1 },
    { kind: "path", d: "M10 3.5V7" },
    { kind: "path", d: "M14 3.5V7" },
    { kind: "path", d: "M10 17v3.5" },
    { kind: "path", d: "M14 17v3.5" },
    { kind: "path", d: "M3.5 10H7" },
    { kind: "path", d: "M3.5 14H7" },
    { kind: "path", d: "M17 10h3.5" },
    { kind: "path", d: "M17 14h3.5" },
  ],
};

/** A memory module: blocks on the stick, pins below it. */
const memory: GlyphArt = {
  label: "Memory",
  shapes: [
    { kind: "rect", x: 2.5, y: 5.5, width: 19, height: 10, rx: 2 },
    { kind: "rect", x: 5.5, y: 8.5, width: 3, height: 4, rx: 1 },
    { kind: "rect", x: 10.5, y: 8.5, width: 3, height: 4, rx: 1 },
    { kind: "rect", x: 15.5, y: 8.5, width: 3, height: 4, rx: 1 },
    { kind: "path", d: "M8 16v3.5" },
    { kind: "path", d: "M12 16v3.5" },
    { kind: "path", d: "M16 16v3.5" },
  ],
};

/** Two platters on one body: the volume a filesystem lives on. */
const disk: GlyphArt = {
  label: "Disk",
  shapes: [
    { kind: "path", d: "M5 5.5a7 2.5 0 0 1 14 0 7 2.5 0 0 1 -14 0" },
    { kind: "path", d: "M5 5.5V12a7 2.5 0 0 0 14 0V5.5" },
    { kind: "path", d: "M5 12v6.5a7 2.5 0 0 0 14 0V12" },
  ],
};

/** One link going down to two: a network with attached interfaces. */
const network: GlyphArt = {
  label: "Network",
  shapes: [
    { kind: "circle", cx: 12, cy: 5, r: 2.5 },
    { kind: "circle", cx: 5.5, cy: 18.5, r: 2.5 },
    { kind: "circle", cx: 18.5, cy: 18.5, r: 2.5 },
    { kind: "path", d: "M12 8v4" },
    { kind: "path", d: "M5.5 12h13" },
    { kind: "path", d: "M5.5 12v4" },
    { kind: "path", d: "M18.5 12v4" },
  ],
};

export type GlyphKey = "monitor" | "cpu" | "memory" | "disk" | "network";

export const GLYPH_ART: Record<GlyphKey, GlyphArt> = {
  monitor,
  cpu,
  memory,
  disk,
  network,
};

/** The plugin id, from `package.json` name without the `bb-plugin-` prefix. */
export const PLUGIN_ID = "system-monitor-graphs";

/** Registered under these names: `experimental_Icon` resolves them app-wide. */
export const GLYPH_ICON_NAMES: Record<GlyphKey, string> = {
  monitor: `${PLUGIN_ID}/monitor`,
  cpu: `${PLUGIN_ID}/cpu`,
  memory: `${PLUGIN_ID}/memory`,
  disk: `${PLUGIN_ID}/disk`,
  network: `${PLUGIN_ID}/network`,
};

/** The art `assets/icon.svg` must match. */
export const BRAND_GLYPH: GlyphKey = "monitor";
