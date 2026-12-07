// The plugin's glyphs, rendered from the shape data in `lib/glyphs.ts` and
// registered as app icons in `definePluginApp` setup.
//
// bb's built-in icon vocabulary has no CPU, memory, disk, network, or monitor
// mark, so a name like "MemoryStick" silently falls back to `Zap`. Registering
// namespaced glyphs ("system-monitor/cpu", …) makes every card show the mark it
// asks for, in one visual language: `currentColor` so the host theme paints
// them, and `className` honored for sizing. `assets/icon.svg` — the manifest
// branding icon bb masks — is the same monitor artwork; a test keeps them equal.
import * as React from "react";
import {
  GLYPH_ART,
  GLYPH_ICON_NAMES,
  STROKE_WIDTH,
  VIEWBOX,
  type GlyphArt,
  type GlyphKey,
  type GlyphShape,
} from "../../lib/glyphs";

interface GlyphProps {
  className?: string;
}

function Shape({ shape }: { shape: GlyphShape }) {
  switch (shape.kind) {
    case "rect":
      return (
        <rect x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx={shape.rx} />
      );
    case "path":
      return <path d={shape.d} />;
    case "circle":
      return <circle cx={shape.cx} cy={shape.cy} r={shape.r} />;
  }
}

function Glyph({ art, className }: { art: GlyphArt; className?: string }) {
  return (
    <svg
      viewBox={VIEWBOX}
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKE_WIDTH}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role="img"
      aria-label={art.label}
      aria-hidden={true}
    >
      {art.shapes.map((shape, index) => (
        <Shape key={index} shape={shape} />
      ))}
    </svg>
  );
}

function glyphComponent(key: GlyphKey) {
  const art = GLYPH_ART[key];
  return function PluginGlyph({ className }: GlyphProps) {
    return <Glyph art={art} className={className} />;
  };
}

export const MonitorGlyph = glyphComponent("monitor");
export const CpuGlyph = glyphComponent("cpu");
export const MemoryGlyph = glyphComponent("memory");
export const DiskGlyph = glyphComponent("disk");
export const NetworkGlyph = glyphComponent("network");

/** Every glyph this plugin registers, under its own plugin id. */
export const PLUGIN_GLYPHS: ReadonlyArray<{
  name: string;
  component: React.ComponentType<{ className?: string }>;
}> = (Object.keys(GLYPH_ART) as GlyphKey[]).map((key) => ({
  name: GLYPH_ICON_NAMES[key],
  component: glyphComponent(key),
}));
