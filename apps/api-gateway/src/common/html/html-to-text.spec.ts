import { performance } from "perf_hooks";
import { htmlToText } from "./html-to-text";

/**
 * Regression tests for ADR 0100. Each block names the CodeQL rule whose
 * finding it closes; the inputs are the exact bypasses the old regex chains
 * admitted, so these fail against the pre-fix implementation.
 */
describe("htmlToText", () => {
  describe("js/bad-tag-filter", () => {
    it("removes a script element whose close tag has trailing space", () => {
      // /<\/script>/ does not match "</script >" — the old chain left the
      // script body in the output.
      const out = htmlToText("<script >alert(1)</script >tail");
      expect(out).not.toContain("alert(1)");
      expect(out).toBe("tail");
    });

    it("removes a style element whose close tag has trailing space", () => {
      const out = htmlToText("<style >.x{color:red}</style >Hello");
      expect(out).not.toContain("color:red");
      expect(out).toBe("Hello");
    });

    it("removes a script tag carrying attributes", () => {
      const out = htmlToText('<script type="text/javascript">evil()</script>ok');
      expect(out).not.toContain("evil()");
      expect(out).toBe("ok");
    });
  });

  describe("js/incomplete-multi-character-sanitization", () => {
    it("does not let a nested tag reassemble after removal", () => {
      // A single-pass .replace() of /<[^>]+>/ turns "<scr<script>ipt>" into
      // "<script>" — the sanitizer builds the tag it was removing.
      //
      // The property that matters is that no executable markup survives into
      // the output, not that every character which *looks* like code is
      // erased: the result is text/plain, so a literal "alert(1)" in it is
      // just letters. The scanner consumes "<scr<script>" as one malformed
      // tag (the first unquoted '>' ends it), leaving "ipt>alert(1)" as text.
      const out = htmlToText("<scr<script>ipt>alert(1)</script>done");
      expect(out).not.toContain("<script>");
      expect(out).not.toContain("<scr");
      expect(out).toBe("ipt>alert(1)done");
    });
  });

  describe("js/double-escaping", () => {
    it("decodes each entity exactly once", () => {
      // Decoding &amp; before &lt; rewrites "&amp;lt;" into "<", inventing a
      // tag the document never contained.
      expect(htmlToText("&amp;lt;script&amp;gt;")).toBe("&lt;script&gt;");
    });

    it("decodes ordinary entities", () => {
      expect(htmlToText("Caf&eacute; &amp; Co")).toBe("Café & Co");
    });

    it("decodes numeric and hex references", () => {
      expect(htmlToText("&#8364;5 &#x20AC;6")).toBe("€5 €6");
    });

    it("leaves a bare ampersand alone", () => {
      expect(htmlToText("Tom & Jerry")).toBe("Tom & Jerry");
    });
  });

  describe("js/polynomial-redos", () => {
    it("stays linear on many '<style' prefixes", () => {
      // The old /<style[^>]*>[\s\S]*?<\/style>/ rescanned to end-of-input from
      // every '<style'. Assert the growth curve, not absolute time, so this is
      // not a machine-speed benchmark: 16x the input costs a linear scan ~16x
      // and the old regex ~256x, and the bound sits 4x from each.
      //
      // Noise only ever adds time, so each size keeps its best of 20 runs,
      // interleaved so a slow stretch hits both sizes. Each run is short
      // (well under a scheduler timeslice, even at CI speed) so some run
      // escapes preemption. One Date.now() reading per size flaked on CI —
      // why each choice is what it is: ADR 0100, 2026-10-05 review row.
      const inputs = [250, 4000].map((n) => "<style".repeat(n));
      htmlToText(inputs[1]); // warm the JIT before anything is timed
      const best = [Infinity, Infinity];
      for (let round = 0; round < 20; round++) {
        inputs.forEach((input, k) => {
          const start = performance.now();
          htmlToText(input);
          best[k] = Math.min(best[k], performance.now() - start);
        });
      }
      const [small, large] = best;
      // Floor of 1ms (main's floor idea, from the 2026-12-04 flake): a reading
      // that rounds to 0 on a fast machine cannot make the bound 0. The old
      // regex at 4000 is tens of ms, so the floor still catches it.
      expect(large).toBeLessThan(Math.max(small * 64, 1));
    });

    it("terminates on an unterminated style element", () => {
      expect(htmlToText("<style>.x{" + "a".repeat(1000))).toBe("");
    });
  });

  describe("structure and content", () => {
    it("keeps text and breaks blocks onto separate lines", () => {
      // Open and close of a block each contribute a break, so paragraphs end
      // up separated by a blank line — the normal shape for a text/plain
      // alternative.
      expect(htmlToText("<p>Hello</p><p>World</p>")).toBe("Hello\n\nWorld");
    });

    it("does not end a tag at a '>' inside a quoted attribute", () => {
      expect(htmlToText('<a title="a>b">link</a>')).toBe("link");
    });

    it("drops comments including anything that looks like markup inside", () => {
      expect(htmlToText("a<!-- <script>x</script> -->b")).toBe("ab");
    });

    it("drops style and script content", () => {
      expect(htmlToText("<style>.x{color:red}</style>Hello")).toBe("Hello");
    });

    it("treats a bare '<' as literal text", () => {
      expect(htmlToText("5 < 10")).toBe("5 < 10");
    });

    it("honours maxChars", () => {
      expect(htmlToText("<p>abcdefghij</p>", 4)).toBe("abcd");
    });

    it("returns empty string for empty input", () => {
      expect(htmlToText("")).toBe("");
    });
  });
  describe("hr and the inbound-mail options (ADR 0090 audit of PR #435 at e2d8ef93a)", () => {
    it("breaks the line at an <hr>", () => {
      expect(htmlToText("above<hr>below")).toBe("above\nbelow");
    });

    it("joins across inline tags by default, spaces them when asked", () => {
      expect(htmlToText("$<b>18</b>.40")).toBe("$18.40");
      expect(htmlToText("Hello<b>world</b>", 0, { spaceForInlineTags: true })).toBe(
        "Hello world",
      );
    });

    it("keeps paragraph gaps by default, one break per boundary when asked", () => {
      expect(htmlToText("<p>A</p><p>B</p>")).toBe("A\n\nB");
      expect(htmlToText("<p>A</p><p>B</p>", 0, { oneBreakPerBoundary: true })).toBe("A\nB");
      // <br> always breaks, so an explicit empty line survives.
      expect(
        htmlToText("<div>A</div><div><br></div><div>B</div>", 0, { oneBreakPerBoundary: true }),
      ).toBe("A\n\nB");
    });
  });
});
