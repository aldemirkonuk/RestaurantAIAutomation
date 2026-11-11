# Data requests: LCBO and Vinmonopolet

Written 2026-11-11. Owed by ADR 0263 (frozen branch `ws/wine-inventory-6051ef`, the "State-shop scales" ruling) and reopened by ADR 0363 ruling 1.
The lab drafts. The founder sends, registers and pays. Nothing here was sent, registered or downloaded.

## 1. LCBO

### Verified today (2026-11-11), public pages only

- Terms page: https://www.lcbo.com/content/lcbo/en/corporate-pages/terms-and-conditions.html
  - Use is limited: "for your personal, non-commercial use".
  - Copying is barred: "You shall not copy, modify, publish, transmit, distribute".
  - Scraping is barred: "Use of any automated system or software to extract data".
  - Commercial use needs consent: "without LCBO's written permission".
  - The only contact named is Customer Care, 1-800-668-5226. It is for orders and feedback, not permissions.
- Freedom of Information page: https://www.lcbo.com/content/lcbo/en/corporate-pages/about/media-centre/freedom-of-information.html
  - Requests must "Be submitted in writing".
  - Channel: email foi.privacy@lcbo.com, or mail to 100 Queens Quay East, 9th Floor, Toronto, ON M5E 0C7.
  - Fee: "Include the mandatory $5 application fee". More fees may apply for large volumes.
- Glossary: https://www.lcbo.com/content/lcbo/en/corporate-pages/glossary.html
  - Defines "Dry" as residual sugar with "no perceived sweetness". So LCBO links sugar to perception in its own words.
- robots.txt (https://www.lcbo.com/robots.txt) blocks search and product view pages for all crawlers.

### Not verified

- That LCBO's lab measures residual sugar for every listed wine, and how (method, date). The glossary does not say.
- The exact name of LCBO's sweetness band today (for example "Sweetness Descriptor" or a 0 to 30 code). Not seen on any page read.
- A dedicated channel for research or data-licence requests. None found. The FOI office is the only written, formal route found. Whether it would treat this as a records request is not verified.
- Whether a public API or open-data file exists. None found on the pages read.
- The section of the terms footer (https://www.lcbo.com/en/terms-of-use and /en/legal) gave 404; the footer link above was used instead.

### Channel recommendation

Send to foi.privacy@lcbo.com. It is the only written channel LCBO publishes, and it answers in a fixed process. Customer Care is a fallback only. The $5 fee is the founder's payment.

### Request draft (ready to send, 160 words)

> Subject: Request for wine sugar and sweetness records, research evaluation
>
> Dear Freedom of Information and Privacy Office,
>
> I am [NAME] of [ORGANISATION], a small software team studying how measured wine chemistry relates to perceived sweetness.
>
> I request, for up to 2,000 wine products currently or recently listed:
> 1. LCBO product number (SKU).
> 2. Vintage, where recorded.
> 3. Laboratory residual sugar, in grams per litre.
> 4. The sweetness descriptor or band LCBO assigned.
> 5. The date the sugar value was measured.
>
> A spreadsheet or CSV file would be ideal. If 2,000 is too many, a smaller set is welcome.
>
> Purpose: research evaluation only. We will not redistribute the data, publish it, or use it commercially. We will cite LCBO in any internal report.
>
> We are happy to sign a data-use agreement or accept any terms you set. I will pay the $5 application fee by the method you prefer.
>
> Kind regards,
> [NAME], [ORGANISATION], [EMAIL]

The 2,000 cap is the lab's choice, not a measured catalogue size. The founder may change it.

### What a reply would and would not let the lab do

- Would: check whether a wine's lab sugar predicts LCBO's perceived band. That tests the lab's sugar-to-sweetness trait mapping against a real answer key.
- Would: give a held-out key for EXP-S1 style sugar work, evaluation only (ADR 0363 ruling 2 reading).
- Would not: say whether any guest likes a wine. The band is a trait label set by LCBO, not liking data.
- Would not: ship in the product, feed a commercial feature, or be shared outside the lab. The terms bar commercial use without written permission.
- Would not: cover wines LCBO does not list, which likely includes most Turkish wines (not verified).

## 2. Vinmonopolet

### Verified today (2026-11-11)

- Developer portal: https://api.vinmonopolet.no/
  - Registration is required: "you need to register first and then subscribe to the product".
  - A key is required, sent in the header "Ocp-Apim-Subscription-Key".
- Terms page: https://api.vinmonopolet.no/terms-of-service
  - It holds no terms text. It only links a PDF: "API Vinmonopolet - Terms of service 2024-09-01.pdf".

### Not verified

The terms PDF was not opened. Opening it through WebFetch saves the file to disk, and ADR 0263 ruling 24 treats saved files as downloads needing a yes (15 PDFs were auto-saved that way on 2026-10-05). So each of these is not verified, with no Norwegian original to quote:

- Permitted use: not verified.
- Attribution: not verified.
- Redistribution: not verified.
- Commercial use: not verified.
- Rate limits or quotas: not verified.

To close this, the founder (or a session with a per-file yes) opens the PDF in a browser and reads five clauses. It is one file of unknown size.

Also not verified, from judge.md row 7 (frozen branch, `research/flavor-lab/docs/evidence/routes/judge.md:15`): that the API exposes the taste clocks at all, and which clocks are panel-set rather than importer-set.

### Recommendation: no, do not ask for a registration yes now

- The liking study found item features rank below the crowd's own ratings. For an unrated item, features alone score 0.528 to 0.645, below crowd ratings in 3 of 5 sets (`research/flavor-lab/liking-study/FINDINGS.md:143`). Adding features to ratings gained only +0.022 to +0.033 in 3 sets (`FINDINGS.md:156`).
- Vinmonopolet clocks are more item features. They are trait labels, not liking data. The best case adds a small gain the study says is small.
- judge.md rated this route "weak": no per-SKU flag for who set a clock, and each trait covers only part of the catalogue.
- The terms are still unread, so even a key may not permit the use.
- Revisit only if the lab later needs a trait answer key for cold-start items and the LCBO request fails.

## 3. What the founder has to do

LCBO:
1. Fill [NAME], [ORGANISATION], [EMAIL], check the 2,000 cap, and email the draft to foi.privacy@lcbo.com.
2. Pay the $5 fee as the office asks, and forward any reply or terms to the lab before anyone uses the data.

Vinmonopolet:
1. Nothing now (recommendation is no). If you want the terms read, open the 2024-09-01 terms PDF yourself or give a per-file yes for it.
2. Registering for a key stays a separate yes; do not register until the terms are read.
