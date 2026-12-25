/**
 * Grades a parsed supplier paper against a hand-written answer. Code only: no
 * model judges anything here.
 *
 * Two numbers matter more than accuracy:
 *   wrongAndSilent  a wrong figure with nothing on the paper telling a person
 *                   to look. This is the one that ends up in stock and cost.
 *   falseAlarms     a clean paper sent to review for no reason.
 */

const same = (want, got) => {
  if (typeof want === "number" && typeof got === "number") return Math.abs(want - got) < 0.005;
  return (want ?? null) === (got ?? null);
};

/** One case against one parsed document. Only the fields the case names are graded. */
function grade(expected, doc) {
  const fields = [];
  const checks = doc.fieldChecks ?? [];
  const add = (lineNo, field, want, got) => {
    const ok = same(want, got);
    const said = (doc.warnings ?? []).length > 0;
    fields.push({ lineNo, field, want: want ?? null, got: got ?? null, ok, silent: !ok && !said });
  };
  const { lines, checks: wantChecks, says, silent, ...header } = expected;
  for (const [f, want] of Object.entries(header)) add(null, f, want, doc[f]);
  if (lines) {
    add(null, "lines.length", lines.length, (doc.lines ?? []).length);
    lines.forEach((l, i) => {
      for (const [f, want] of Object.entries(l)) add(i + 1, f, want, doc.lines?.[i]?.[f]);
    });
  }
  const problems = [];
  if (wantChecks) {
    const key = (c) => `${c.lineNo ?? "paper"}.${c.field}`;
    const got = new Set(checks.map(key));
    const want = new Set(wantChecks.map(key));
    for (const k of want) if (!got.has(k)) problems.push(`no one is sent to look at ${k}`);
    for (const k of got) if (!want.has(k)) problems.push(`someone is sent to look at ${k} for nothing`);
  }
  for (const s of says ?? [])
    if (!(doc.warnings ?? []).some((w) => w.includes(s))) problems.push(`the paper does not say "${s}"`);
  const falseAlarm = silent === true && (doc.warnings ?? []).length > 0;
  if (falseAlarm) problems.push(`a clean paper is sent to review: ${doc.warnings.join(" | ")}`);
  return {
    fields,
    problems,
    falseAlarm,
    clean: silent === true,
    pass: problems.length === 0 && fields.every((f) => f.ok),
  };
}

function summarise(results) {
  const all = results.flatMap((r) => r.fields);
  const byField = {};
  for (const f of all) {
    const row = (byField[f.field] ??= { right: 0, of: 0 });
    row.of += 1;
    if (f.ok) row.right += 1;
  }
  return {
    cases: results.length,
    casesPassed: results.filter((r) => r.pass).length,
    fields: all.length,
    fieldsRight: all.filter((f) => f.ok).length,
    wrongAndSilent: all.filter((f) => f.silent).length,
    cleanPapers: results.filter((r) => r.clean).length,
    falseAlarms: results.filter((r) => r.falseAlarm).length,
    byField,
  };
}

module.exports = { grade, summarise };
