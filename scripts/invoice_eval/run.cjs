#!/usr/bin/env node
/**
 * The invoice reader, measured.
 *
 *   node scripts/invoice_eval/run.cjs            replay: offline, no key
 *   node scripts/invoice_eval/run.cjs --json     the same, as JSON
 *   node scripts/invoice_eval/run.cjs --live DIR the real model on real papers
 *
 * REPLAY feeds the hand-written replies in datasets/invoice_eval/cases.json
 * through DocumentExtractorService.extract. It measures what the gateway does
 * with a reply, good or bad. It says NOTHING about how well a model reads.
 *
 * LIVE reads DIR/<name>.(jpg|png|webp|pdf) with ANTHROPIC_API_KEY and grades it
 * against DIR/<name>.expected.json (the `expected` shape of cases.json). It
 * spends money and sends the papers to the model. Keep real papers out of git.
 *
 * INVOICE_EVAL_SRC points at another copy of apps/api-gateway/src, to compare
 * two versions on the same cases. Exits 1 when a case fails.
 */
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "../..");
const gateway = path.join(root, "apps/api-gateway");
const { grade, summarise } = require("./grade.cjs");

require(require.resolve("ts-node", { paths: [gateway] })).register({
  transpileOnly: true,
  project: path.join(gateway, "tsconfig.json"),
  compilerOptions: { module: "commonjs" },
});
require(require.resolve("reflect-metadata", { paths: [gateway] }));
require(require.resolve("@nestjs/common", { paths: [gateway] })).Logger.overrideLogger(["error"]);
const src = path.resolve(process.env.INVOICE_EVAL_SRC || path.join(gateway, "src"));
const { DocumentExtractorService } = require(path.join(src, "procurement/documents/document-extractor.service.ts"));

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ";
const verdicts = { record() {} };

/** An extractor whose model answers with the case's own replies, in order. */
function replayer(replies) {
  const left = [...replies];
  const asked = [];
  const client = {
    async call(opts) {
      asked.push(opts);
      opts.nf.eventRef?.settle?.(null);
      if (!left.length) throw new Error("the case holds no further reply");
      const r = left.shift();
      return { stop_reason: "end_turn", content: [{ type: "text", text: typeof r === "string" ? r : JSON.stringify(r) }] };
    },
  };
  const config = { get: (k) => (k === "ANTHROPIC_API_KEY" ? "replay" : undefined) };
  return { extractor: new DocumentExtractorService(config, client, verdicts), asked };
}

async function replay(cases) {
  const out = [];
  for (const c of cases) {
    const { extractor, asked } = replayer([c.reply, ...(c.secondReply === undefined ? [] : [c.secondReply])]);
    const doc = await extractor.extract(PNG, "image/png", null);
    out.push({ id: c.id, ...grade(c.expected, doc), calls: asked.length });
  }
  return out;
}

async function live(dir) {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("not measured: ANTHROPIC_API_KEY is not set");
    process.exit(2);
  }
  const { ModelClientService } = require(path.join(src, "common/model-client/model-client.service.ts"));
  // Every table read and write answers empty: this run leaves no ledger row.
  const nothing = new Proxy(function () {}, {
    get: (_t, k) => (k === "then" ? (done) => done({ data: null, error: null }) : nothing),
    apply: () => nothing,
  });
  const config = { get: (k) => process.env[k] };
  const client = new ModelClientService(config, { supabase: nothing, getClient: () => nothing });
  const extractor = new DocumentExtractorService(config, client, verdicts);
  const names = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp|pdf)$/i.test(f)).sort();
  const out = [];
  for (const f of names) {
    const key = path.join(dir, `${f.replace(/\.[^.]+$/, "")}.expected.json`);
    if (!fs.existsSync(key)) {
      console.error(`skipped ${f}: no ${path.basename(key)}`);
      continue;
    }
    const doc = await extractor.extract(fs.readFileSync(path.join(dir, f)).toString("base64"), null, null);
    out.push({ id: f, ...grade(JSON.parse(fs.readFileSync(key, "utf8")), doc) });
  }
  return out;
}

async function main() {
  const at = process.argv.indexOf("--live");
  const results =
    at > 0
      ? await live(path.resolve(process.argv[at + 1] || ""))
      : await replay(JSON.parse(fs.readFileSync(path.join(root, "datasets/invoice_eval/cases.json"), "utf8")).cases);
  if (!results.length) {
    console.error("not measured: no paper was graded");
    process.exit(2);
  }
  const s = summarise(results);
  if (process.argv.includes("--json")) console.log(JSON.stringify({ summary: s, results }, null, 1));
  else {
    for (const r of results.filter((x) => !x.pass)) {
      console.log(`FAIL ${r.id}`);
      for (const f of r.fields.filter((x) => !x.ok))
        console.log(`  ${f.lineNo ? `line ${f.lineNo} ` : ""}${f.field}: want ${JSON.stringify(f.want)}, got ${JSON.stringify(f.got)}${f.silent ? "  (and nothing says so)" : ""}`);
      for (const p of r.problems) console.log(`  ${p}`);
    }
    const worst = Object.entries(s.byField).filter(([, v]) => v.right < v.of);
    for (const [k, v] of worst) console.log(`field ${k}: ${v.right}/${v.of}`);
    console.log(
      `${at > 0 ? "LIVE" : "REPLAY (hand-written replies, no model)"}: ${s.casesPassed}/${s.cases} cases, ${s.fieldsRight}/${s.fields} fields right, ` +
        `${s.wrongAndSilent} wrong with nothing said, ${s.falseAlarms}/${s.cleanPapers} clean papers sent to review`,
    );
  }
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}

if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exit(2);
  });
