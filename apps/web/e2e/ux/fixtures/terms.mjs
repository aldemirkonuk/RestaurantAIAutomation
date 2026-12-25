/** The data terms every owner of a new restaurant meets first: the page's real words, as the gateway serves them. */
const terms = {
 "readable": true,
 "reason": null,
 "version": 1,
 "digest": "58168398423676aa959288b592c9859d52a76cd6ba2fd474e601262c0ac08e50",
 "statements": [
  {
   "key": "vendor-mail-to-anthropic",
   "kind": "fact",
   "text": "Every vendor email thread this house receives — its messages and their PDF and image attachments — is sent WHOLE to Anthropic, to read it and draft replies. Nothing is masked for this flow.",
   "evidence": []
  },
  {
   "key": "vendor-mail-to-gemini",
   "kind": "fact",
   "text": "Vendor email is also read by Google Gemini, for email intelligence and extraction.",
   "evidence": []
  },
  {
   "key": "jev-tone-scoring",
   "kind": "fact",
   "text": "Jev (built by TypeSafe) reads the LATEST part of a vendor message, with names, emails, phone numbers, private topics, account numbers, government ids and credentials removed first — never an automated message — and only while this switch is on and an owner has accepted these terms in their current version. The earlier thread a reply quotes is cut off at the reply headers and separators Gmail, Outlook and Apple Mail write in Turkish and English. Up to the last 365 days of mail is read once the switch is first turned on. The cut and the removal are rule-based passes: an earlier message quoted in a shape the cut does not know, a name the removal was never told, or a private matter written in words its list does not hold, can still get through. A message not written in Turkish or English is not sent at all.",
   "evidence": []
  },
  {
   "key": "jev-retention-unagreed",
   "kind": "fact",
   "text": "TypeSafe states it does not train on customer data. What it keeps of a masked message, and for how long, is NOT yet agreed with Mudavym in writing.",
   "evidence": []
  },
  {
   "key": "jev-readings-kept-as-numbers",
   "kind": "fact",
   "text": "Jev's own reading of a message — a point on a scale, never the text — is kept as Mudavym's internal data.",
   "evidence": []
  },
  {
   "key": "house-list-searches",
   "kind": "fact",
   "text": "Names taken from this house's own list — a wine's producer, name and vintage — are searched on the web through Serper, to check a menu's wines against what the web says about them. Those searches are this house's data: they run only once an owner has accepted terms that name Serper, and never before. Mudavym's nightly refresh of critic scores and prices also searches, through Serper, the names of wines in Mudavym's shared wine library, which can include wines first read from a house's list.",
   "evidence": []
  },
  {
   "key": "catalogue-lookups",
   "kind": "fact",
   "text": "Mudavym's own catalogue tools can send a restaurant's name and city, a city, or a wine's producer, name and vintage to Google Maps, Apify (which reads OpenTable for us), Yelp, Vivino, OpenTable, Wine-Searcher and CellarTracker, and can keep what comes back: photos, restaurant listings and wine records. No page of this house starts them — they run only when Mudavym starts them itself. A name typed for this house, or taken from its list, is this house's data, so each of these services is named below.",
   "evidence": []
  },
  {
   "key": "other-connections",
   "kind": "fact",
   "text": "This house's data also reaches every other service listed below, each for the reason its row gives: Sentry (error reports), Google (Gmail, sign-in, Drive and Calendar), Microsoft (sign-in and profile), Plivo, Twilio and Meta's WhatsApp (text messages), SendGrid (email, when it is the mail path), Firebase, Expo and the browsers' own push services (notifications), Toast (point of sale), Stripe (billing), Serper (web search), OpenAI (only when a key is set), the US National Weather Service (the house's map point, for its forecast), the look-up services named in the two statements above, and the services Mudavym itself runs on: Supabase (the database), CloudAMQP (the message queue), Upstash (the cache), Railway (the servers) and Vercel (the web app and its /api relay). A check in Mudavym's build fails whenever its code can send to a host this list does not name.",
   "evidence": []
  },
  {
   "key": "not-a-vendor-consent",
   "kind": "term",
   "text": "This acceptance is the house's own — it instructs Mudavym and accepts its subprocessors. It is not the vendor's people's consent; they are never asked. The lawful footing for sending their masked words is this house's own interest in its vendor relations.",
   "evidence": []
  },
  {
   "key": "responsibility",
   "kind": "term",
   "text": "The house remains responsible for what it sends to a vendor and for the accuracy of its own records. Mudavym is a processor of the house's data for the purposes named above, not the house's legal or compliance advisor.",
   "evidence": []
  }
 ],
 "subprocessors": [
  {
   "name": "Anthropic",
   "host": "api.anthropic.com",
   "what": "vendor mail, whole, for reading and drafting replies",
   "when": "every inbound vendor message",
   "masked": false
  },
  {
   "name": "Google Gemini",
   "host": "generativelanguage.googleapis.com",
   "what": "vendor mail, for email intelligence and extraction",
   "when": "every inbound vendor message",
   "masked": false
  },
  {
   "name": "TypeSafe (Jev)",
   "host": "api.typesafe.ai",
   "what": "the latest part of a vendor message, masked",
   "when": "only while this house's switch is on",
   "masked": true
  },
  {
   "name": "Sentry",
   "host": "sentry.io",
   "what": "error reports, with identities removed",
   "when": "when the product errors",
   "masked": false
  },
  {
   "name": "Gmail / Google",
   "host": "gmail.googleapis.com, smtp.gmail.com",
   "what": "vendor email: sending it and watching the inbox",
   "when": "every vendor email",
   "masked": false
  },
  {
   "name": "Google account, Drive and Calendar",
   "host": "www.googleapis.com, oauth2.googleapis.com, accounts.google.com",
   "what": "Google sign-in, the connected person's profile, the mail archive written to Drive, calendar sync",
   "when": "sign-in, and while a Google connection is on",
   "masked": false
  },
  {
   "name": "Microsoft",
   "host": "login.microsoftonline.com, graph.microsoft.com",
   "what": "sign-in (Outlook/365) and the connected person's profile",
   "when": "sign-in, and while a Microsoft connection is on",
   "masked": false
  },
  {
   "name": "Plivo",
   "host": "api.plivo.com",
   "what": "text messages and calls: the number and the words",
   "when": "SMS reminders, summaries and vendor calls",
   "masked": false
  },
  {
   "name": "Twilio",
   "host": "api.twilio.com",
   "what": "text messages: the number and the words",
   "when": "only for a house that connects a Twilio sender",
   "masked": false
  },
  {
   "name": "Meta (WhatsApp)",
   "host": "graph.facebook.com",
   "what": "WhatsApp messages: the number and the words",
   "when": "only for a house that connects a WhatsApp sender",
   "masked": false
  },
  {
   "name": "SendGrid",
   "host": "api.sendgrid.com",
   "what": "outgoing email: the address and the letter",
   "when": "only when SendGrid is set as the mail path",
   "masked": false
  },
  {
   "name": "Firebase (FCM)",
   "host": "fcm.googleapis.com",
   "what": "push notifications: the words shown on the phone or in Chrome",
   "when": "app and browser notifications",
   "masked": false
  },
  {
   "name": "Expo",
   "host": "exp.host",
   "what": "mobile push notifications: the title and words shown on the phone",
   "when": "app notifications",
   "masked": false
  },
  {
   "name": "Browser push services",
   "host": "updates.push.services.mozilla.com, web.push.apple.com, notify.windows.com",
   "what": "browser notifications: the words shown, encrypted for the browser",
   "when": "only for a person who turns on browser notifications",
   "masked": false
  },
  {
   "name": "Toast",
   "host": "toasttab.com",
   "what": "point-of-sale orders, stock and menu events",
   "when": "continuous, for houses on Toast",
   "masked": false
  },
  {
   "name": "Supabase",
   "host": "supabase.co",
   "what": "the house's own data — the system of record",
   "when": "continuous",
   "masked": false
  },
  {
   "name": "Serper",
   "host": "google.serper.dev",
   "what": "web searches built from a wine's producer, name and vintage: checking a menu's wines, critic scores and prices",
   "when": "for this house's list, only once an owner has accepted these terms; nightly for Mudavym's shared wine library",
   "masked": false
  },
  {
   "name": "Google Maps Platform",
   "host": "maps.googleapis.com, places.googleapis.com",
   "what": "a restaurant's name and city, a city, or the house's own Google place id; photos and listings that come back",
   "when": "only when Mudavym runs its catalogue, discovery or map-point tools",
   "masked": false
  },
  {
   "name": "Apify (OpenTable reader)",
   "host": "api.apify.com",
   "what": "a restaurant's name and city, handed to a reader of OpenTable's pages; photos that come back",
   "when": "only when Mudavym runs its catalogue tools",
   "masked": false
  },
  {
   "name": "Yelp",
   "host": "api.yelp.com",
   "what": "a restaurant's name and city; photos that come back",
   "when": "only when Mudavym runs its catalogue tools",
   "masked": false
  },
  {
   "name": "Vivino",
   "host": "www.vivino.com",
   "what": "a wine's name; label photos that come back",
   "when": "only when Mudavym runs its catalogue tools",
   "masked": false
  },
  {
   "name": "OpenTable",
   "host": "www.opentable.com",
   "what": "a city, to list its restaurants",
   "when": "only when Mudavym runs its discovery tools",
   "masked": false
  },
  {
   "name": "Wine-Searcher",
   "host": "www.wine-searcher.com",
   "what": "a wine's producer, name and vintage; the wine record read from the page",
   "when": "only when Mudavym runs its wine-research tool",
   "masked": false
  },
  {
   "name": "CellarTracker",
   "host": "www.cellartracker.com",
   "what": "a wine's producer, name and vintage; the wine record read from the page",
   "when": "only when Mudavym runs its wine-research tool",
   "masked": false
  },
  {
   "name": "Stripe",
   "host": "api.stripe.com",
   "what": "the house's name and email, and a card on file (the card is typed on Stripe's own page)",
   "when": "when an owner sets up billing",
   "masked": false
  },
  {
   "name": "OpenAI",
   "host": "api.openai.com",
   "what": "auction-wine research questions",
   "when": "only when an OpenAI key is set",
   "masked": false
  },
  {
   "name": "US National Weather Service",
   "host": "api.weather.gov",
   "what": "the house's map point (to four decimal places), for its local forecast",
   "when": "houses in the United States",
   "masked": false
  },
  {
   "name": "Open Food Facts",
   "host": "world.openfoodfacts.org",
   "what": "an inventory item's barcode, or the name typed for it, to fill in what is in it",
   "when": "only when someone asks to look an item up; nothing is kept until the house confirms",
   "masked": false
  },
  {
   "name": "USDA FoodData Central",
   "host": "api.nal.usda.gov",
   "what": "the name typed for a raw ingredient, to fill in what is in it",
   "when": "only when someone asks to look an item up, and only when Mudavym has a key for it",
   "masked": false
  },
  {
   "name": "CloudAMQP",
   "host": "cloudamqp.com",
   "what": "the message queue between Mudavym's own servers — house events in transit",
   "when": "continuous",
   "masked": false
  },
  {
   "name": "Upstash",
   "host": "upstash.io",
   "what": "the cache and background jobs — copies of house data for a short time",
   "when": "continuous",
   "masked": false
  },
  {
   "name": "Railway",
   "host": "railway.app",
   "what": "the servers Mudavym runs on — every request and every job",
   "when": "continuous",
   "masked": false
  },
  {
   "name": "Vercel",
   "host": "vercel.com",
   "what": "the web app's pages, and any call sent through its /api relay to Mudavym's servers",
   "when": "every visit",
   "masked": false
  }
 ],
 "changedSince": {},
 "acceptance": null,
 "current": false,
 "yours": {
  "current": false
 },
 "jev": {
  "enabled": false,
  "effective": false,
  "pausedBecause": null
 }
}

export default {
  route: '/calendar',
  ready: '[role=dialog]',
  root: '[role=dialog]',
  legal: true, // consent text: its length is the lawyer's, only its layout is ours
  api: ({ path }) => (path === '/settings/data-terms' ? terms : undefined),
}
