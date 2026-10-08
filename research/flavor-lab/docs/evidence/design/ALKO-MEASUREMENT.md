# How Alko measures sugar, acidity and sweetness, and whether the lab may use its price list (2026-10-03)

> Evidence file, session 6051ef. Read-only web research; no data file downloaded, nothing signed in or submitted.
> Tags: [cited] = read today at the source key listed at the end; [inferred]; [recalled] = not checked. Not legal advice.

## Verdict

- **Sugar and acidity are analysis figures.** They come from a supplier's lab certificate for the offered vintage or
  from Alko's accredited lab (ACL), and are redone when the vintage changes. Alko does not say which lab's number is
  published. [cited GL26, ACL21, QC20]
- **Alko's still-wine band uses acidity as well as sugar.** Alko's own definition is the EU rule on sugar and total
  acidity as tartaric acid, with worked examples inside both F1 windows. [cited MK12, MK15, VS25] Alko's sparkling
  bands are different: house cut-offs on sugar alone. [cited KMK15]
- **Admissible for F1 v2, with a caveat.** In the two-class windows, Alko's band can stand in for the acidity test. It
  is Alko's stated rule on Alko's own figures, not an independent measurement, and nothing shows the rule being applied
  product by product.
- **There is no price-list file to download today.** The old xlsx URL now returns an HTML page, the price-list page has
  returned 404 since July 2025, and the new site (relaunched early 2026) lists no price list. The last archived xlsx is
  from 2022.
- **Even if it existed, three things stand in the way.** The terms allow only private viewing and printing, forbid
  commercial use of text and images, and grant no licence. robots.txt disallows `ClaudeBot` and `anthropic-ai`
  site-wide. The firewall returns 403 to non-browser clients. The lab should not fetch it; any other route (asking
  Alko, archive copies) is the founder's call.

## How each field is measured

| Field | Method | Source | Confidence |
|---|---|---|---|
| Sugar g/l (`Sokeri g/l`; WFC `sugar`) | Lab analysis. Special-edition and sale-to-order sellers must submit measured values with a certificate (method, date, batch, tester) for the offered vintage, or ≤3 years old if non-vintage. Tender wines go to ACL after sensory evaluation; the final decision follows the results. ACL re-analyses on vintage change and checks values against per-group permitted ranges. Blank = none or <1 g/l | [cited GL26 §5.1, §6.1, App. 4; ACL21; VS25] | High that it is analytical; **low on whose number is published** (supplier vs ACL) |
| Acidity g/l (`Hapot g/l`, price-list column 22) | Lab analysis, same route as sugar. ACL's registered method is total acids as tartaric (M-204, OIV MA-AS313-01); its 2025 analyser also measures total acidity | Column [cited MCP, third party]; method [cited RV26, VK25 PDF p.29]; "TA as tartaric" [inferred] | Medium |
| Sweetness band, still (`kuiva`/`puolikuiva`/`puolimakea`/`makea`; WFC `dryness`) | Alko defines it as EU Part B: dry ≤4, or ≤9 if TA ≥ sugar−2; medium dry ≤12, or ≤18 if TA ≥ sugar−10; medium sweet ≤45; sweet >45. Examples: 7 g/l + TA 6 = dry; 7 + TA 4 = medium dry; 17 + TA 8 = medium dry; 17 + TA 6 = medium sweet. The word sits in the taste description, written by Alko's sensory team for the general selection; sale-to-order sellers supply "taste style" themselves | Rule [cited MK12 (cites Reg. 607/2009 Annex XIV), MK15 (13.5.2015), VS25 (Alko trainer, Nov 2025)]; authorship [cited TD17, QC20, GL26 §6.1] | Medium. **Rule = sugar + acidity, not a pure sugar cut**; per-product rule vs panel call [unverified] |
| Sweetness, reds | Alko says reds carry no sweetness marking, only the sugar figure | [cited VS25] | Medium |
| Sweetness, sparkling | Consumer bands on sugar only: 0–12 / 12–17 / 17–32 / 32–50 / >50. Not the EU terms (brut nature, extra brut and brut are lumped) | [cited KMK15, MK15] | High for 2015; current use [unverified] |
| WFC `acidity` | String band on non-reds only (0 of 231 reds), matching Alko's sensory acidity words (e.g. "keskihapokas"). **Not g/l** | Schema [cited: parquet footer of `data/raw/sommbench_wfc/wfc-test.parquet`, no rows read]; P-ground-truth-first.md:100-102; origin [inferred] | Medium |
| Lab tooling in sensory | A taste-type prediction from lab data may pre-screen tender samples; the final evaluation stays sensory | [cited LAB21] | High (2021) |

**Alko vs others.** All of the above is Alko's own text (terms, guidelines, ACL/QC pages, sweetness charts, the sugar
article, the 2025 annual report) except two items: the column list (MCP, a third-party parser) and "the file is gone"
(APF). SommBench describes WFC as extracted programmatically from retailer websites, with 9 attributes and no vintage.
[cited SB §3.2]

**Vintage and the WFC link.** Alko's figures belong to the vintage on sale: certificates are per vintage, ACL re-tests
on vintage change, and taste descriptions are redone per vintage and pack [cited GL26, ACL21, TD17]. WFC has no vintage
field, and its URLs use the pre-2026 `alko.fi/en/products/<id>/` format, so it was scraped from product pages before
the relaunch [inferred]. WFC's sugar and band therefore come from the same page snapshot and refer to the same vintage
[inferred]. The product page and the price list's `Sokeri g/l` most likely share one product record [inferred]. A later
price list would carry later vintages; the old file had a `Vuosikerta` column, so a join must match on it [cited MCP].

## The price list: terms and file

- **URL** (historical): `https://www.alko.fi/INTERSHOP/static/WFS/Alko-OnlineShop-Site/-/Alko-OnlineShop/fi_FI/Alkon%20Hinnasto%20Tekstitiedostona/alkon-hinnasto-tekstitiedostona.xlsx`.
  **Filename** `alkon-hinnasto-tekstitiedostona.xlsx`; in Dec 2024 the page called it a daily-updated file of nearly 30
  fields [cited HP].
- **HEAD, 2026-10-03 15:13 UTC** (`curl -sIL`, browser User-Agent): `HTTP/2 200`, `content-type: text/html;
  charset=utf-8`, **no Content-Length**, Next.js headers (`vary: rsc, next-router-state-tree…`). The path now serves an
  HTML page, not the xlsx. **15:29 UTC** with curl's default UA: `HTTP/2 403`, `text/html`, `content-length: 8055`, via
  Azure Front Door (`x-azure-ref`).
- **Last archived xlsx** (Wayback CDX metadata only): 2021-12-19 and 2022-10-01, type
  `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, 1,645,865 B and 1,657,541 B. These are archive
  record lengths (≈ file size), not Content-Length.
- **Page gone, not on the new site.** `alko.fi/valikoimat-ja-hinnasto/hinnasto` captures are 200 through 2025-07-11
  (the last a bot-challenge page) and 404 from 2025-07-29 [cited CDX]. The site relaunched early 2026 [cited VK25 PDF
  p.12]. Its Finnish static sitemap (1,209 URLs, fetched today) has no price-list page, and the footer's "Tietoa
  valikoimasta" (`/fi/valikoimat`) page links no file [cited SM, T26]. A third-party scraper says the file is gone
  since the rebuild [cited APF].
- **Terms** ("Alko Oy:n digitaalisten palveluiden käyttöehdot", 4.2.2026 [T26]; same §1 text in the 27.02.2025
  version [T25]). §1: Alko owns the Service, its content and all rights in it. The only grant reads: "Palvelua saa
  katsella, selata ja tulostaa Asiakkaan omaa, yksityistä käyttöään varten" (view, browse and print for own private
  use). Text and images may not be used commercially or in any way that infringes Alko's IP. Press releases may be used
  for journalism with the source named. The user is liable for unauthorised use; using the Service accepts the terms,
  which Alko may change. **No licence, no open-data grant, and no mention of scraping, automated access, text and data
  mining, ML or AI.** [cited T26] The 2024 price-list page added no terms of its own [cited HP].
- **robots.txt** (fetched 2026-10-03): `Disallow: /` for GPTBot, CCBot, Google-Extended, **anthropic-ai, ClaudeBot**,
  Bytespider, Amazonbot, AhrefsBot and Applebot-Extended; `Disallow: */rest/*` for every agent [cited R]. A third
  party reports Incapsula bot protection on the old site [cited MCP CLAUDE.md]; today non-browser clients get 403.
- **Law.** Finnish copyright law §13b allows commercial text and data mining unless reserved in machine-readable form
  (metadata or digital terms); research organisations have a separate allowance [cited TTVK, law summary]. Whether the
  AI-bot disallow is that reservation, and whether the list is a protected catalogue under §49, is unchecked
  [inferred / recalled]. Mudavym is a company, so the research allowance is unlikely to cover it [inferred].

## What this means for F1 v2

- **The ledger attack ("Alko's band may be a house sugar cut, not Part B") is answered for still wines by Alko's own
  definition**: acidity enters, and the worked examples sit inside the 6–9 and 14–18 windows. This matches the lab's
  measurements: 101/104 white+rosé in-set, and the 3/3 split at 9 g/l that a sugar-only cut cannot produce
  (F1-LABEL-DECISION.md:81, :120).
- **In the windows the band is a one-bit readout** of TA ≥ s−2 (6–9) or TA ≥ s−10 (14–18), which is what v2 step 3
  needs. So it is **admissible as an acidity instrument**, with basis `alko` = "Alko's published Part B rule on Alko's
  own analysis figures".
- **Dependencies to name in the v2 report:** (a) no evidence the word is computed per product rather than given by the
  panel or seller; (b) whether the published number is the supplier's or ACL's; (c) whether the rule runs on unrounded
  lab values while sugar is published as an integer (9 and 18 g/l are most exposed); (d) Alko's text omits the 3.5 g/l
  TA floor, which v2 uses only to set the windows. The 3 out-of-set rows are where to look for (a)–(c).
- **The red exclusion is consistent with Alko**: reds carry no sweetness marking, so WFC `dryness` on reds is not
  Alko's band [inferred]. **F2 flag** (outside this ruling): Alko's sparkling bands are sugar-only house cuts, not EU
  dosage terms [cited KMK15].
- **Option 5 (HapotGl verifier) has nothing to run on.** No current file exists. A 2021/22 archive copy would need the
  founder's yes to download, carry stale vintages, and still face the terms and robots.txt. Asking Alko (customer
  service or ACL) for permission or data is a separate founder fork.

## Unverified

- Whether each still wine's sweetness word is rule-computed or a panel call. Alko states the rule and the authorship,
  not the mechanism, and I found no 2026 supplier or ACL page that says.
- Whose sugar and acidity number is published, and the supplier-vs-ACL tolerance ("permitted ranges" are given without
  values) [ACL21]. That `Hapot g/l` is total acidity as tartaric.
- Whether the new site exposes the price list outside the Finnish static sitemap (sv/en sitemaps and APIs not read).
  Valvira/LVV and EU label tolerances for sugar terms: not researched.
- WFC's scrape date, and whether WFC `dryness` is Alko's word or a SommBench mapping of it (sparkling "kuiva" = 12–17
  g/l would explain "dry" up to 19 g/l) [inferred].
- **Disclosure:** robots.txt, the sitemap and the 15:13 HEAD went out with a browser User-Agent before I saw that
  alko.fi blocks non-browser clients. I fetched no alko.fi page after that; everything else came from Wayback copies,
  Alko's Contentful PDF CDN, Ruokavirasto, arXiv and GitHub.

## Sources (WB = web.archive.org/web; AL = www.alko.fi; CF = assets.eu.ctfassets.net/5wdmhh7f9rpx)
T26 WB/20260212102308/https://AL/fi/kayttoehdot · T25 WB/20251122092939/https://AL/kayttoehdot · R AL/robots.txt · SM AL/fi/sitemap.xml?type=staticPages · HP WB/20241215183917/https://AL/valikoimat-ja-hinnasto/hinnasto · CDX web.archive.org/cdx/search/cdx?url=AL/valikoimat-ja-hinnasto/hinnasto (and the xlsx URL)
MK12 WB/20150427111351/https://AL/contentassets/1d01836aaeed463fb98054bfb30199a7/fi/viinien_makeusastemerkinnat_112012.pdf · MK15 WB/20160805104119/http://AL/contentassets/1d01836aaeed463fb98054bfb30199a7/fi/viinien_makeusastemerkinnat.pdf · KMK15 WB/20160805151524/http://AL/contentassets/9dfd5db0a6a74ec7b86a8b909f05de87/fi/kuohuviinien-makeusastemerkinnat-kuluttajaviestintaan-2015.pdf · VS25 WB/20251128072840/https://AL/juoma-ruoka/juomatietous/viinit/viinin-sokerit
GL26 CF/4JUcTmUj3UlRMM05iWXiqq/fd49ab751b9f98f7c7c6cfd83bf4e50a/ (Guidelines, 22 June 2026) · VK25 CF/65t4kQTAp6MiSTkdqzr41Z/ef3c769713803c9adb3d6843bf33c8bd/Alko_Vuosikertomus_2025_FI.pdf · RV26 ruokavirasto.fi/globalassets/laboratoriopalvelut/ruokaviraston-hyvaksymat-laboratoriot/rekisteriotteet/alko-oy-alkoholintarkastuslaboratorio_helsinki.pdf (7.8.2026) · QC20 WB/20200415141307/https://AL/en/alko-inc/about-alko/world-class-service/quality-control
ACL21 WB/20210711024734/https://AL/en/alko-inc/acl/acl-knows-the-ingredients-in-a-beverage · TD17 WB/20201028173135/https://AL/en/alko-inc/for-suppliers/news-and-information/2017/changes-in-updating-the-product-taste-description-of-wines · LAB21 WB/20211023181520/https://AL/en/alko-inc/for-suppliers/news-and-information/2021/utilization-of-laboratory-analysis-in-the-sensory-evaluation-of-product-searches-will-be-continued
SB arxiv.org/html/2603.12117 · MCP github.com/markusl/alko-mcp @778a89b (src/utils/excel-parser.ts, CLAUDE.md) · APF apify.com/studio-amba/alko-scraper · TTVK ttvk.fi/lakimuutokset/tekijanoikeuden-rajoitukset
