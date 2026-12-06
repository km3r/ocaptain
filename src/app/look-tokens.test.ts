/** The crew colour tokens in globals.css must match CREW_PALETTE, which generated images use. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CREW_COLORS, CREW_PALETTE, DEFAULT_CREW_COLOR } from "@/domain/look";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");

/** The declarations of the rule whose selector list ends with this crew colour's selector. */
function block(color: string): string {
  const start = css.indexOf(`[data-crew-color="${color}"] {`);
  if (start < 0) return "";
  return css.slice(start, css.indexOf("}", start));
}

describe("crew colour tokens", () => {
  it.each(CREW_COLORS)("%s matches the palette", (c) => {
    expect(block(c)).toContain(`--crew-band: ${CREW_PALETTE[c].band};`);
    expect(block(c)).toContain(`--crew-tile: ${CREW_PALETTE[c].tile};`);
  });

  it("the default colour is also the :root value", () => {
    expect(css).toContain(`:root,\n[data-crew-color="${DEFAULT_CREW_COLOR}"] {`);
  });
});
