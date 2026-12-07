// Artwork tests: the manifest icon file and the registered glyphs are the same
// drawing, and the drawing survives bb's own asset validator.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  BRAND_GLYPH,
  GLYPH_ART,
  GLYPH_ICON_NAMES,
  PLUGIN_ID,
  STROKE_WIDTH,
  VIEWBOX,
  serializeGlyphSvg,
} from "../lib/glyphs.ts";

const ASSET = new URL("../assets/icon.svg", import.meta.url);

test("assets/icon.svg is exactly the registered monitor glyph", () => {
  const file = readFileSync(ASSET, "utf8");
  assert.equal(file, serializeGlyphSvg(GLYPH_ART[BRAND_GLYPH]));
});

test("the branding asset passes bb's SVG shape rules", () => {
  const svg = readFileSync(ASSET, "utf8");
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.ok(svg.includes(`viewBox="${VIEWBOX}"`));
  assert.ok(!/<!DOCTYPE|<\?/.test(svg), "no doctype or processing instruction");
  assert.ok(
    !/<(script|handler|listener|iframe|foreignObject|image|style)\b/i.test(svg),
    "no script or external-content elements",
  );
  assert.ok(!/\son[a-z]+=/i.test(svg), "no event attributes");
  assert.ok(!/href=/i.test(svg), "no href of any kind");
  assert.ok(!/url\(|src\(|image\(|image-set\(/i.test(svg), "no CSS image references");
  assert.ok(!svg.includes("\\"), "no CSS escapes");
  // Colors do not survive masking, so the asset must carry shape only.
  assert.ok(!/<(rect|path|circle)[^>]*\sfill=/i.test(svg), "shapes carry no fill");
});

test("every glyph fits its 24 grid once the stroke is accounted for", () => {
  const half = STROKE_WIDTH / 2;
  const size = Number(VIEWBOX.split(" ")[2]);
  for (const [key, art] of Object.entries(GLYPH_ART)) {
    for (const shape of art.shapes) {
      if (shape.kind === "rect") {
        assert.ok(shape.x - half >= 0, `${key}: rect left edge`);
        assert.ok(shape.y - half >= 0, `${key}: rect top edge`);
        assert.ok(shape.x + shape.width + half <= size, `${key}: rect right edge`);
        assert.ok(shape.y + shape.height + half <= size, `${key}: rect bottom edge`);
      } else if (shape.kind === "circle") {
        assert.ok(shape.cx - shape.r - half >= 0, `${key}: circle left edge`);
        assert.ok(shape.cy - shape.r - half >= 0, `${key}: circle top edge`);
        assert.ok(shape.cx + shape.r + half <= size, `${key}: circle right edge`);
        assert.ok(shape.cy + shape.r + half <= size, `${key}: circle bottom edge`);
      }
    }
    assert.ok(art.label.length > 0, `${key}: needs an accessible name`);
  }
});

test("glyph names are unique and namespaced to this plugin", () => {
  const names = Object.values(GLYPH_ICON_NAMES);
  assert.equal(new Set(names).size, names.length, "duplicate icon name rejects setup");
  for (const name of names) {
    assert.match(name, new RegExp(`^${PLUGIN_ID}/[a-z0-9-]+$`), `${name} must be namespaced`);
  }
});
