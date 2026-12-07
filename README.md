# WorkerPool

Website for **workerpool.ca**: free candidate profiles for temporary residents in Canada and foreign workers abroad, plus employer and licensed-partner interest. Hosted on Cloudflare Pages with Pages Functions and a D1 database. No paid analytics or third-party trackers.

## What's here

| Path | What it is |
|---|---|
| `index.html` | Home page |
| `apply/index.html` | Candidate questionnaire (`/apply/`, `/apply/#signin`) |
| `admin/index.html` | Admin dashboard (`/admin/`): analytics, candidates, employer interest |
| `assets/wpa.js` | First-party visit tracking |
| `functions/api/collect.js` | Saves page visits |
| `functions/api/interest.js` | Saves employer and partner interest |
| `functions/api/submit.js` | Saves candidate profiles |
| `functions/api/admin/[[path]].js` | Admin data API, protected by `ADMIN_KEY` |
| `functions/api/auth/*` | Accounts: sign up, sign in, sign out, forgot and reset password |
| `functions/api/profile.js` | Saves a candidate's questionnaire as they go |
| `functions/api/resume.js` | Resume upload and removal (private R2 storage) |
| `intake/` | Client intake forms (`/intake/?f=trv-out` or a personal link `/intake/?i=CODE`): the client creates an account or signs in, fills the form (saves as they go) and uploads each document, then submits. They can reopen a submitted form to make changes |
| `assets/intake-config.js` | Intake form catalog (Temporary: Outside / Inside Canada; Permanent; Citizenship) and each form's questions, conditions and document list. Shared by the client page, the admin tab and the server. Ready now: every Temporary residence form, Outside Canada (TRV, super visa, eTA, transit visa, study permit, LMIA and LMIA-exempt work permits, C11 business owner work permit, spousal OWP, IEC, TRP) and Inside Canada (visitor record, TRV from inside Canada, study permit extension, work permit extension or new employer, C11 business owner work permit, PGWP, spousal OWP, BOWP, vulnerable worker OWP, restoration, TRP), plus Citizenship: adult 18+ (CIT 0002: PR status, 1,095-day physical presence with every trip, 5-year addresses and activities, taxes, language proof for ages 18–54, prohibitions, ceremony choices) and minor under 18 (CIT 0003). Partner firms pay the Permanent residence price ($20) for citizenship forms. Forms reuse the TRV form's shared sections. Every Inside Canada and Citizenship form has an **Entry to Canada: first and most recent** section (`entry`); older answers saved under `status` are moved there by `upgradeIntake()` when read. Check a new form with a script that walks every `if` condition before going live. The C11 forms (`c11-out`, `c11-in`) follow IRCC's "Business owners seeking only temporary residence – [R205(a) – C11]" instructions (May 27, 2025): 51% ownership, 18-month maximum, support funds (LICO × family size × 18 months) separate from business funds with provenance, significant benefit business plan, exit plan and temporary intent, Employer Portal offer under "C11 – Business Owner – Temporary Purpose" with the $230 compliance fee; the inside form adds who may apply in Canada (R199) and C11 extensions. Add a form to `FORMS` and set `ready: 1` to switch on its link |
| `admin/quick.js`, `quick/`, `assets/quick-config.js`, `functions/api/quick/[[path]].js` | Admin **Temporary forms** tab: type a client's name (phone, email optional), tick only the parts needed (personal details, passport, digital photo, contact, marital status, family information IMM 5707, education, work history, languages, residence, travel, background, entry to Canada, status in Canada, financial documents, free text; each 📎 document can be ticked on its own), add your own questions and documents, and get a link (`/q/TOKEN`) to copy, WhatsApp or email. The client opens it **without signing up**, answers save as they type, uploads documents, gives consent and submits (partial allowed). Submissions show highlighted in the tab (with a count on the tab) and are emailed to `info@workerpool.ca` (or the `QUICK_EMAIL` variable) with every answer and the documents attached (up to 25 MB; larger files are downloaded in admin). Per form: view/download files, ZIP with a summary PDF, print, status and notes, let the client edit or add more, extend or turn off the link, destroy documents, delete. Questions reuse the intake forms' sections; each form is frozen when created. Tables `quick_forms` and `quick_docs` are created automatically; files go to the `RESUMES` R2 bucket under `quick/` |
| `functions/api/intake/[[path]].js` | Intake API: client routes (start, save, upload, submit, reopen) and admin routes under `/api/intake/admin/` (links, list, open, files, status, delete) |
| `admin/intake.js` | Admin **Intake forms** tab |
| `admin/profile-scan.js` | Admin **Profile scanner** tab: enter one person's age, education, language scores, Canadian and foreign work experience (by NOC), job offer and relatives in Canada, press **Scan profile**, and see score, eligibility, latest cut-off, gap and chances for every Express Entry program and category draw, the Atlantic Immigration Program, every PNP stream (BC, AB, SK, MB, ON, NWT, Yukon, NS, NB, PEI, NL; Québec PSTQ cut-offs for reference), and all 14 RCIP and 6 FCIP communities. Optional "what-if job offer" scores offer-based programs with an assumed offer (labelled What-if). Reuses the calculator specs headless (`window.WPCalcHeadless` hook in `tools/calculators/calc.js`) so scoring stays in one place; cut-offs come from `/api/draws`. Runs only in the browser: nothing typed is saved or sent. Print / save as PDF from the results |
| `admin/ai-text.js`, `admin/ai-text-files.js` | Admin **AI text check** tab: paste text, or upload a .docx / .pdf / .txt to find hidden marks left by AI tools and copy-paste (hidden tag-character or variation-selector text, decoded and shown; zero-width and other invisible characters; direction controls; unusual spaces; Cyrillic/Greek look-alike letters; ChatGPT citation markers and `utm_source=chatgpt.com` link tags; optionally em dashes, curly quotes, markdown), highlighted in place, with a cleaned copy to copy or download. Chatbot phrases and `[Your Name]` placeholders are listed for review but never changed. Statistical watermarks (e.g. SynthID) live in word choice and can't be detected or removed this way. **Upload a file** to clean the file itself and download the same type back with its layout kept, re-checked after cleaning: .docx is cleaned run by run in the body, headers, footers, footnotes and comments, plus hidden-formatted (hidden or ≤2 pt) text and AI-tool traces in document details (e.g. "python-docx"); .pdf has invisible characters removed from page content and `/ActualText` spans, look-alike letters and special spaces fixed in the font ToUnicode maps (pages look identical), author/creator/producer/XMP details cleared and C2PA Content Credentials removed (pdf-lib in `assets/vendor/pdf-lib/`). Visible PDF text can't be edited. Runs only in the browser: nothing is saved or sent |
| `admin/pdf-tools.js` | Admin **PDF tools** tab, five tools that run only in the browser (client files are never uploaded, saved or logged): **XFA → flat PDF** (dynamic XFA forms such as IRCC IMM forms are laid out with their answers by pdf.js, then saved through the print dialog as a sharp, searchable PDF or downloaded as an image PDF at 150/200/300 dpi; hybrid XFA and ordinary fillable PDFs have the XFA removed and every field flattened with pdf-lib, or an exact-look image copy); **Compress PDF** (asks the target size first, with presets for the IRCC portal's 4 MB, 2 MB, 1 MB, 500 KB, 250 KB, then tries the mildest option that fits: tidy the file structure → re-compress the photos/scans inside, text stays selectable → turn pages into images, only if allowed; optional black and white); **Merge / split PDF** (merge in any order with optional page ranges per file, form fields flattened first; split by picking pages on thumbnails, by ranges, every N pages or every page, several outputs as one ZIP). Uses the vendored pdf-lib and pdf.js **Images → PDF**: JPG/PNG (also WEBP, GIF, BMP) into one PDF in any order, phone photos turned upright, rotate/remove/reorder, page fitted to the picture or Letter/A4, optional margins and a smaller-file option (iPhone HEIC must be shared as JPG). **Word → PDF**: a .docx is read in the browser (`admin/docx-html.js`: styles, lists, tables with merged cells, pictures, links, page breaks, header and footer on every page) and saved with the browser's **Save as PDF** at the document's page size and margins; footnotes, comments, charts, SmartArt, EMF/WMF pictures and page-number fields are listed as warnings; old .doc files must be saved as .docx first |
| `admin/xfa-editor.js` | Admin **XFA editor** tab: opens dynamic XFA forms (IRCC IMM 5710, IMM 5257, IMM 5645, IMM 5406 …), blank or filled, and shows every field as a clean web form grouped by section, with search, conditional / locked field toggles and add/remove for repeating rows. Fields are bound to the answers the way Adobe does (normal binding by name, `dataRef` bindings, repeating subforms by position). **Validation** uses the rules stored in the form: required (nullTest), max length / comb cells, choice lists, dates (YYYY-MM-DD or the form's bind picture), numbers (lead/fraction digits), text patterns, plus warnings for non-Latin characters and stray spaces. **Save** appends only a new datasets packet as an incremental update (classic xref or xref stream to match the file), so the original bytes are unchanged and IRCC's Reader usage rights (/Perms /UR3) and any signatures stay valid; the saved file is re-opened and checked before download. **Form logic**: the show/hide, grey-out (enableField) and required (markRequired/markUnRequired, mandatory) rules in the form's exit/click/change/initialize scripts are read by a small parser (never executed) and applied live, e.g. IMM 5257 marital status Single greys out and clears the spouse fields. **Run IRCC's Validate** (`admin/xfa-sandbox.js`): the form's own Validate button code (IRCC's validateForm/val/util/color/BC libraries) runs in a sealed sandbox — opaque-origin `sandbox="allow-scripts"` iframe with CSP `default-src 'none'`, the code in a Web Worker with fetch/XHR/WebSocket/importScripts/storage/postMessage removed, a time limit, and only plain data accepted back — over an emulation of Adobe's XFA scripting model; IRCC's first-error message and field are shown, and on success its own script records the validated flag, date, CRC and barcode contents in the answers (ReaderInfo honestly says WorkerPool). Editing an answer afterwards resets those. Also **Export / Import data (XML)** and a read-only **preview** through pdf.js. Encrypted forms (IRCC forms use an empty open password; RC4 40/128, AES-128 and AES-256 supported) are decrypted in memory and the new answers re-encrypted with the same key on save. **Security**: runs only in the browser tab (nothing uploaded, saved or logged; forgotten on Lock), the form's JavaScript never runs while editing (only in the sandbox on Validate), XML with DOCTYPE/entities is refused, all form text is escaped, 40 MB limit. After saving, the form must still be opened in Adobe Reader and its own **Validate** button clicked so the 2D barcodes are rebuilt |
| `admin/markets.js`, `admin/markets-engine.js` | Admin **Market pulse** tab: search any crypto coin, or any stock / ETF on the TSX, TSX Venture, CSE, Cboe Canada, Nasdaq, NYSE, NYSE American, NYSE Arca or Cboe, press **Analyse**, and get a Bullish / Bearish / Sideways read for the next 15 min, 30 min and 1 hour. Each read scores ten indicators (EMA 9/21 gap and slope, regression trend × R², MACD histogram, RSI momentum and overbought/oversold, price vs VWAP, volume flow, higher highs/lows, rate of change), uses ADX and the Choppiness Index to spot sideways markets, flags Bollinger squeezes, shows a likely range (ATR × √bars), support/resistance, the indicator votes, and a walk-forward **track record** of the same model on the symbol's own recent bars against the plain base rate (confidence is capped when it shows no edge). Optional re-analysis every 60 s. The engine is pure JS (`markets-engine.js`, runs in the browser; also loads in Node for testing). Not financial advice |
| `functions/api/markets/[[path]].js` | Market pulse data (admin only, `x-admin-key`): `search?q=` (Yahoo Finance search filtered to Canadian and US listings, plus a built-in crypto list) and `bars?type=crypto|stock&s=` (1-minute and 5-minute candles: stocks from Yahoo Finance; crypto from Binance public market data, then Coinbase, Kraken, Yahoo). Nothing stored; edge-cached 20 s (search 1 h). No API keys needed |
| `partners/` | Partner portal (`/partners/`) for RCICs and immigration law firms: sign up, buy intake form credits, send personal client links, view and download their own clients' submitted forms |
| `functions/api/partners/[[path]].js`, `functions/_partners.js` | Partner API (accounts, credits, Stripe checkout, links, form view/download/ZIP) and shared helpers (tables, prices, sessions, credit ledger) |
| `admin/partners.js` | Admin **Partners** tab: standard prices; **+ Sign up a partner firm** (approved straight away, optional own prices and complimentary forms, set-password link emailed and shown to copy / WhatsApp; the firm accepts the partner terms when it sets its password at `/partners/?setup=…`); per firm: own price per Temporary / Permanent form (empty = standard, 0 = free: unlimited links, no credits needed), complimentary forms (a separate free balance, used before paid credits; turned-off unused complimentary links go back as complimentary), paid credits by hand, new set-up link, approve / pause |
| `b2b/` | B2B Data Entry client portal: application type, information sheet, document checklist |
| `assets/b2b-config.js` | Application types, info sheet sections and document checklists (edit here to add types) |
| `functions/api/b2b/*` | B2B applications: create, save, upload documents, submit (emails admin), reopen a submitted application for edits (emails admin to hold processing; resubmit sends an "Updated" email) |
| `tools/bc/`, `tools/ab/`, `tools/mb/` | Pathway Checks for BC, Alberta and Manitoba: disclaimer, optional consent to share with a licensed RCIC, sign-up, then CRS / FSW / provincial EOI (BC PNP SIRS, AAIP, MPNP) / RCIP community scores and 2026 draws. Built from `tools/src/` with `python3 tools/src/build.py` |
| `tools/index.html`, `tools/calculators/` | Tools hub (`/tools/`) with a **Calculators** section split into Federal (Express Entry: full CRS under current and Nov 3, 2026 rules, FSW 67 points, CEC/FSW/FST eligibility, proof of funds), Provinces and territories (BC SIRS, AAIP EOI, SINP, MPNP EOI, OINP Workforce Priority, Yukon YNP, NWT EOI; eligibility checkers for NS, NB, PEI and NL, which publish no points grid) and Community pilots (RCIP all 14 communities, FCIP all 6). Engine `calc.js`, styles `calc.css`, scoring per program in `specs/*.js` (each cites its official source). Pages and `data/` are generated by `python3 tools/src/calculators/build.py`; edit specs or the build script, then rebuild. Bump `V` in the build script after changing JS/CSS |
| `tools/noc/` | NOC Requirements Checker (`/tools/noc/`): search all 516 NOC 2021 unit groups by code or job title; filter employment requirements by level (must have / usually / may be required), type (education, experience, training, licensing) and province. Data is `tools/noc/noc-2021.json`, built from Statistics Canada's NOC 2021 V1.0 elements file. Link to a NOC directly with `/tools/noc/#64410` |
| `tools/profile-scanner/` | Profile Scanner (`/tools/profile-scanner/`): visitors upload a passport, language test, work letters or pay stubs, education documents and optional notes; the page fills in the CRS factors, shows the score under the November 2026 rules, compares it with recent draws and lists strengths, weaknesses and how many points each improvement is worth. Scoring is the same as the Pathway Check tools. Logic is in `scanner.js` (bump its `?v=` when you change it) |
| `functions/api/tools/scan.js` | Reads one document at a time with Cloudflare Workers AI and returns the facts. Never stores anything: no file, text or result goes to D1, R2, logs or email. Keeps only anonymous counters (`scan_rate` table, created automatically) to limit each visitor to 40 documents an hour and the site to 5,000 a day |
| `tools/wages/` | Median Wage Checker (`/tools/wages/`): job title (designation) or NOC code, province and city → Job Bank low, median and high wage, a table of every region in the province plus Canada, and links to Job Bank's wage page for that title and area. Cities map to economic regions in `places.js` (add a town there). Data in `tools/wages/data/` is rebuilt every Monday by `.github/workflows/wages.yml` (`scripts/wages/build.mjs`) from ESDC's open "Wages" data, picking the newest year automatically, plus Job Bank's job titles. Hourly wages below a province's current minimum wage are raised to it, as Job Bank does; update `scripts/wages/minimum-wages.json` when a province announces a new rate (it applies automatically from its date); run it any time from GitHub → Actions → Median wage data → Run workflow |
| `functions/api/tools/assessment.js` | Saves an assessment the candidate agreed to share (one per province per account) and emails the admin |
| `assets/chat.js` | Live chat widget (on the home page; add the same script tag to any other page) |
| `functions/api/chat-file.js` | Live chat file upload and download for visitors |
| `functions/api/chat.js` | Live chat for visitors. Live 8:00 to 23:00 Edmonton time daily; outside those hours it takes a message plus email |
| `assets/ticker.js` | "Hot & New" ticker under the home page header (add `<div id="hn"></div>` plus the script tag to show it on any other page) |
| `functions/api/news.js`, `functions/_news.js` | Ticker feed, click counting, starter items and trending order |
| `forum/` | Discussion forum (`/forum/`): topics in Temporary residence, Permanent residence, every Provincial Nominee Program, each RCIP and FCIP community, and Jobs (job seekers and employers, by province and city). Every topic shows when it was opened and every reply the exact date and time it was received (shown in the reader's time zone). Posts can't be edited, only removed, and a removed post keeps its number and time |
| `functions/_forum.js` | Forum categories, provinces and cities (edit here to add a category or town; keep existing ids) |
| `functions/api/forum.js` | Forum API: read topics, join with a username, start topics, reply, report, remove own posts. Rate limits: 5 topics and 30 posts an hour per member |
| `news/` | All updates page (`/news/`), linked from the ticker |
| `express-entry-2026/` | Express Entry November 2026 guide: choosing a NOC, high-wage NOC checker (IRCC list, 186 NOCs), experience and job offer points, calculator. NOC list is in the page's script (`const NOC`) |
| `esign/`, `esign/sign/`, `esign/verify/` | **WorkerPool eSign**: subscriber portal (`/esign/`), signing page for signers (`/esign/sign/?t=…`), public verification page (`/esign/verify/`) |
| `functions/_esign.js`, `functions/api/esign/[[path]].js` | eSign tables, audit-trail hash chain, PDF stamping and Certificate of Completion (pdf-lib, vendored in `functions/_vendor/`), emails, plans/offers/subscriptions (Stripe) |
| `assets/esign-ui.js`, `admin/esign.js`, `assets/esign.css` | Sender screens (envelope list, builder with drag-and-drop fields, detail/audit view) shared by admin and the portal; admin **eSign** tab (Envelopes, Plans & offers, Subscribers). PDF pages are drawn with pdf.js (`assets/vendor/pdfjs/`) |
| `admin/pay-attempts.js`, `functions/_payattempts.js` | Admin **Payment attempts** tab: everyone who tried to pay, kept apart from general analytics. Funnel (saw the price → pressed Unlock → opened checkout → typed in card details → paid), then one row per attempt: card declined (with Stripe's reason and how many tries), stopped at bank verification, entered card but didn't finish, left checkout, checkout didn't open, Google Play cancelled/failed, paid. Page steps are stored in D1 `pay_events` (anonymous browser id, city, device; no IP, email or card data; kept 400 days). Card brand, last 4 digits, card country, name and email are read live from Stripe and never copied into D1. Filter Profile Scanner or all paid products (eSign, partner credits, invoices); CSV download |
| `functions/_gdrive.js`, `functions/api/gdrive/` | **Send to Google Drive (for Claude)** on each intake form in admin: copies the answers summary PDF, `00 Answers (for Claude).json` (every answer with its question, the document checklist with files per item, what's missing) and every uploaded document, in checklist order, into `WorkerPool Client Files/<client> - <form> - <date>` in the connected Google Drive, then gives a message to paste into Claude, which builds the client file from that folder. OAuth scope `drive.file` (WorkerPool sees only folders it creates). Setup: Google Cloud → APIs & Services → enable Google Drive API → OAuth consent screen (External, then Publish app) → Credentials → OAuth client ID (Web application) with redirect URI `https://workerpool.ca/api/gdrive/callback` → Cloudflare secrets `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` → admin → Intake forms → open a form → Connect Google Drive |
| `admin/assemble.js` | **Assemble client file** card on each intake form: drop in Claude's letters (PDF; the first is the cover letter), then build the **client info file** (cover letter on top, each document behind its own header sheet in checklist order, red placeholder sheets for missing required documents) or the **IRCC upload pack** ZIP (one PDF per document, pictures shrunk step by step to stay under 4 MB, digital photo kept as JPG, letters, and a list of what's still missing). Runs in the browser with pdf-lib; nothing is uploaded |
| RCIC profiles (`rcic_profiles`) | **RCIC for this file** card next to Assemble: save RCICs once (name, CICC licence, firm, address, phone, email) and pick one per intake form. The RCIC is named on header sheets and footers, an IMM 5476 placeholder is added, and Send to Google Drive passes the RCIC to Claude so letters are written from their point of view |
| `privacy/`, `terms/`, `reset/` | Privacy policy, terms of use, password reset page |
| `schema.sql` | All database tables (`schema-accounts.sql` adds just the account tables) |

## Deploy on Cloudflare (one time)

1. **Create the database.** Cloudflare dashboard → Storage & Databases → D1 → Create → name it `workerpool-db`. Open it → Console → paste all of `schema.sql` → Execute.
2. **Create the site.** Workers & Pages → Create → Pages → Connect to Git → choose `gillonline01313/workerpool`.
   - Framework preset: None. Build command: leave empty. Build output directory: `/`.
   - Save and Deploy.
3. **Connect the database.** Your Pages project → Settings → Bindings → Add → D1 database → Variable name `DB` → database `workerpool-db`. Save.
4. **Set the admin key.** Settings → Variables and Secrets → Add → Type: Secret → Name `ADMIN_KEY` → a long random password only you know. Save.
5. **Redeploy** so steps 3 and 4 take effect: Deployments → latest → Retry deployment.
6. **Add the domain.** Custom domains → Set up a custom domain → `workerpool.ca` (and `www.workerpool.ca`).

Then open `https://workerpool.ca/admin/` and enter your admin key.

## Resume storage

Cloudflare → R2 Object Storage → Create bucket `workerpool-resumes` (keep it private; no public access). Then Pages project → Settings → Bindings → Add → R2 bucket → Variable name `RESUMES` → bucket `workerpool-resumes`. Run `schema-resumes.sql` in the D1 console once, then redeploy.

## CRM (admin → CRM)

Every person who contacts WorkerPool. No single field is required: give at least one of **phone, WhatsApp, Telegram username or email**. The same person is recognized by any of them: phone numbers on their last 10 digits (+1 780…, (780)… and 780… match), a WhatsApp number also matches the same number given as a phone (and the other way round), WhatsApp usernames, Telegram usernames (with or without @ or t.me/) and email. Each person also has **Referred by** (suggested from earlier entries); WhatsApp and Telegram links open a chat (a WhatsApp username opens wa.me/username; a number opens wa.me/number, 10-digit numbers treated as +1).

- **Punch a query:** phone, name, email, how they reached us (call, WhatsApp, email, text, in person, website, referral), date and time (defaults to now, can be changed), service type and what they asked. While you type the number, an existing person is shown ("Already in the CRM … 3 earlier contacts"), and saving adds the query to their history instead of creating someone new. Details we didn't have (email, name) are filled in, never overwritten.
- **Each person's file:** service type, status (New query, Following up, Retained, File in progress, Application submitted, Completed, Not proceeding, Cancelled, Refunded; setting Cancelled or Refunded offers to close their open tasks, and a new call or query from them moves them back to Following up), retained date and fee, RCIC retained (name, firm, licence, date; suggestions from earlier entries and approved partner firms), pinned internal notes, and a dated history of every call, query, email, WhatsApp, meeting, internal note, retention, RCIC retention, status change and intake form. **Last contact** counts only real contact with the person.
- **Send intake forms from the CRM:** pick any ready form; it makes a personal link tied to the person (optionally emailed, always copied, WhatsApp button). Forms they start from it, or with an account using the same email, show with their progress and milestones (started, submitted, resubmitted) in the history; **Open** jumps to the form in Intake forms.
- **Tasks with deadlines:** on each person, **Add task** (File preparation, File review, Document collection, Submit application, Follow up, Call back, Payment follow-up, Refund, Send intake form, Other) with details, a deadline (quick picks: today, tomorrow, 3 days, a week…) and notes. Tick to mark done (untick to reopen), edit the deadline, or delete. Adding, moving, finishing and removing a task is written in the person's history. **Open tasks** at the top of the CRM lists every open task across everyone (Overdue & today / Next 7 days / All open), overdue ones in red, with a tick box to finish them right there; the people list shows each person's open tasks and next deadline, and the CRM tab button shows how many are overdue or due today (red when anything is overdue). Table `crm_tasks`.
- **Website requests come in automatically:** Candidates who ask for a consultant call on the website questionnaire are added (or matched to an existing person) the next time the CRM opens.
- Tables `crm_contacts`, `crm_events` (and `intake_invites.crm_id`) are created automatically. Server: `functions/api/crm/[[path]].js`; screen: `admin/crm.js`.

## Client intake forms (admin → Intake forms)

Pick an application type under **Temporary residence applications** (Outside Canada / Inside Canada) or **Permanent residence applications**. Types marked *Soon* aren't built yet; **Visitor visa (TRV), outside Canada** is ready. Picking a ready type highlights its client link: **Copy link**, send it on WhatsApp, or **Preview** it. Open *Make a personal link for one client* to create a link with the client's name (and optionally email it to them); the table shows when each personal link was opened and how many forms were started and submitted. **Turn off** stops a personal link working.

The client opens the link, creates a WorkerPool account (or signs in), fills the form and uploads documents. Questions and the document checklist change with their answers (married → marriage certificate, host in Canada → invitation letter and host's status, employed → job letter and pay slips, under 18 → birth certificate and consent letter, and so on). Submit stays locked until every required answer and document is in. One account can fill forms for several family members.

Under **Client forms**, submitted forms show highlighted as **New** (or **Updated** after a resubmission) until you open them, and the tab shows the count. Open one to see every answer by section, the documents grouped by checklist item (View / Download / **Download all files**), anything still missing, and the account's contact details. Set a work status and private notes, **Print / save PDF**, **Copy answers**, **Let client edit and resubmit**, or delete the form and its files permanently. `ADMIN_EMAIL` gets an email for each submission and resubmission; the client gets a confirmation.

**Partial submissions.** Clients don't have to finish everything to submit. If required answers or documents are still missing, the button reads **Submit what I have so far**, they confirm, and the form is submitted flagged **Partial** with its real % complete and the number of missing items (stored in `partial` / `missing_n`). Admin sees a *Partial* badge in the list and the missing items in the form view; the admin email lists what's missing. The client sees **Continue filling** on their form to add the rest and resubmit. Building the complete file from a partial form asks for confirmation first.

**Send sections back to the client.** In the admin form view, **Send sections back to the client** lets you tick one or more sections (and/or **Documents**), with a message. *Tick sections with missing items* pre-selects the incomplete ones. The client is emailed a link (`/intake/?o=FORM_ID`, also copyable or sent by WhatsApp); their form opens with those sections outlined and editable, plus any section whose questions depend on them (e.g. travel history → its trips). Every other section is locked, and the server only saves changes to the sections sent back. You can also send back **single questions** instead of a whole section: open a section's **Questions** list and tick only the ones to fix (**Tick only the missing questions** does this for every unanswered required question). The client sees just those questions editable, marked with a line, and the rest of that section stays locked; in a repeatable section (jobs, trips) the rows stay as they are and only the ticked question can change in each. You can also **ask new questions** that aren't on the form (as many as you need, each with an answer type: short answer, long answer, Yes/No, date or number, plus an optional note); the client answers them in an **Additional questions** section at the top of their form, and the answers stay with the form, in the admin and partner views and in the complete file (stored in `intake_returns.questions`, answers under `x_asked`). Saved as `sectionId.questionKey`; the picker is `assets/intake-sendback.js`, shared with the partner portal. Documents can only be uploaded or removed if Documents was sent back (requested documents still work). They press **Send back**; you get a *Sections returned* email and the form shows as new. **Email reminder**, **Withdraw** (locks the form again as submitted) and the history of earlier send-backs are on the same card. Sending back again replaces the open one. Table `intake_returns` is created automatically.

**Consent, the complete file and destroying documents.** Before Submit, the client must tick an explicit consent: WorkerPool uses the information only to prepare the application, the team permanently destroys every uploaded document once the file is complete, and the complete submitted file is shared with the client for future reference. They must also choose, separately, whether WorkerPool should **save the complete file** for future reference (kept in their account until they ask to remove it) or not (removed 30 days after it's shared). The exact wording and time are stored with each submission, asked again on every resubmission, and the client can change the save choice later. In the admin form view, **Create & share complete file with client** builds one ZIP (an answers summary PDF plus every document in numbered folders, up to 95 MB), puts it in the client's account and emails them; then **Destroy uploaded documents** deletes every upload permanently and emails the client. Files the client chose not to save are removed automatically after 30 days. A form can't be reopened once its documents are destroyed. Consent wording: `CONSENT_TEXT` and `KEEP_TEXT` in `assets/intake-config.js` (bump `CONSENT_V` when you change it); the file builder is `functions/_intake_file.js`.

The TRV form follows IRCC's Application for Visitor Visa (IMM 5257), Schedule 1 (IMM 5257B), the Family Information form (IMM 5707 / IMM 5645) and the online visitor visa document checklist. Tables (`intakes`, `intake_docs`, `intake_invites`) are created automatically; files go to the private `RESUMES` R2 bucket under `intake/`. When you change `assets/intake-config.js` or `admin/intake.js`, bump the `?v=` on their imports (`intake/index.html`, `admin/index.html`, `admin/intake.js`).

## Hosting on Cloudflare only (no GitHub)

The site no longer needs GitHub. `node deploy/build.mjs` (needs esbuild) makes:
- **`dist.zip`**: the public website plus one compiled `_worker.js` that does everything the `functions/` folder does (same URLs, same handlers, `_headers` and `_redirects` applied). Server code, build scripts, schemas, this README and the Android signing key are never included.
- **`cron/dist/worker.js`**: the scheduled jobs (Latest draws 3× a day, flight alerts every 3 hours) as one file for a separate Worker.

**One-time move** (Cloudflare dashboard):
1. Workers & Pages → Create → Pages → **Upload assets** (Direct Upload) → project name e.g. `workerpool-site` → upload `dist.zip` → Deploy.
2. New project → Settings → **Bindings**: D1 database `DB` = `workerpool-db`; R2 bucket `RESUMES` = `workerpool-resumes`; Workers AI `AI`.
3. Settings → **Variables and Secrets**: add the same ones the old project has. Secrets can't be read back from the old project, so take each value from where it comes from: `ADMIN_KEY` (yours), `ADMIN_EMAIL`, `SITE_URL` = `https://workerpool.ca`, `RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET` (Resend), `STRIPE_SECRET_KEY` (+ `STRIPE_TAX`), `MAIL_FROM`, `REPLY_TO`, `BULK_FROM`, `MAIL_ADDRESS`, `TP_TOKEN`/`TP_MARKER`/`TP_MARKET` (Travelpayouts), `TELEGRAM_BOT_TOKEN`, `GOOGLE_PLAY_SERVICE_ACCOUNT`, `ANDROID_CERT_SHA256`, `SCANNER_SECRET` and `MAIL_SECRET` (only if you set them before; use the same values, or existing scanner links and unsubscribe links stop working), `SCANNER_FREE`, `CARE_TEAM`. `GITHUB_TOKEN` is no longer used.
4. Deployments → **Create deployment** → upload `dist.zip` again (bindings and secrets only apply to new deployments). Test on `workerpool-site.pages.dev`.
5. Old project → Custom domains → remove `workerpool.ca` and `www.workerpool.ca`; new project → Custom domains → add both.
6. Scheduled jobs: Workers & Pages → Create → **Worker** → name `workerpool-cron` → Deploy → **Edit code** → replace everything with `cron/dist/worker.js` → Deploy. Settings → Bindings → D1 `DB` = `workerpool-db`; Variables: `ADMIN_KEY` (lets `https://workerpool-cron.<you>.workers.dev/?run=draws&batch=0&key=…` run a batch now). Settings → Triggers → **Cron Triggers**: `2,7,12,17,22,27 * * * *` (draws; runs only at 8, 14 and 20 h Edmonton time, one batch of sources every 5 minutes) and `17 */3 * * *` (flight alerts).

**Every later update:** run `node deploy/build.mjs`, then the site project → Create deployment → upload `dist.zip`. Change the scheduled jobs by pasting the new `cron/dist/worker.js`.

**What moved off GitHub Actions:** Latest draws are read inside Cloudflare (`scripts/draws/core.mjs`, used by `functions/_drawstore.js`) and kept in D1 (`site_data`, created automatically); the site reads that first and falls back to `data/draws.json`. Saskatchewan publishes its results as a PDF, which Cloudflare can't read: add Saskatchewan draws by hand (or run `node scripts/draws/fetch.mjs` on a computer with `pdftotext`, then redeploy). The **Median wage data** (`scripts/wages/build.mjs`) changes about once a year: run it on a computer and redeploy when ESDC publishes new wages. Free Cloudflare plans allow only 10 ms of processing per request; if draw refreshes fail with a CPU-limit error, the Workers Paid plan (US$5/month) removes that limit.

## Partner intake forms for RCICs and law firms (/partners/)

Licensed representatives (RCICs, lawyers, Ontario paralegals, Quebec notaries, or firms employing them) create their own account at `/partners/` with their firm name, licence number and contact details, and accept the partner terms. **Every new firm needs your approval.** The firm can sign in but only sees "Waiting for approval" until you approve it: no credits, no payments, no links. `ADMIN_EMAIL` gets an "Approve new intake partner" email for each application, and admin → **Partners** shows the count on the tab with the firm marked *Needs approval* (check RCIC licences on the CICC public register at college-ic.ca, lawyers on their law society's directory). Open the firm and press **Approve firm** (they're emailed and can start) or **Decline** (optional reason, emailed to them; they can't sign in). Pause an approved firm any time.

**Pricing.** $10 CAD per Temporary residence intake form and $20 CAD per Permanent residence intake form (change both in admin → Partners → Save prices; new purchases use the new price). Firms buy credits with Stripe Checkout (same `STRIPE_SECRET_KEY` as the Profile Scanner; `STRIPE_TAX` = `on` adds GST/HST). No webhook: the payment is confirmed with Stripe when the firm returns, and each Stripe session adds credits exactly once. Without Stripe, add credits by hand in admin → Partners (also use this for e-Transfer payments or free trials; use a minus number to remove). Permanent residence credits can't be bought until a Permanent residence form is built.

**Links.** Each personal client link uses one credit of its kind and opens **one** form for **one** client account (a second person using the same link is refused). Turning a link off before the client starts the form returns the credit. Clients see the firm's name on the form; their consent names the firm (`partnerConsent` in `assets/intake-config.js`) and there's no "keep a copy with WorkerPool" choice. On submit the firm, `ADMIN_EMAIL` and the client are emailed.

**What the firm can do** (only with its own clients' forms, and only once submitted): view every answer and document, download each file or one ZIP (answers summary PDF plus every document in numbered folders, built on the spot), print/save PDF, copy answers, set its own work status and private notes, reopen the form for the client with a message, and, after downloading the ZIP, delete the uploaded documents from WorkerPool (the client is emailed).

**Partial forms and sending sections back.** Partner firms see the same *Partial* badge and missing items as admin. In a client's form, **Send sections back to your client** works exactly like the admin version (tick sections and/or Documents, message, email/WhatsApp link, reminder, withdraw, history); it sets the firm's work status to *Waiting for client*, and the client's email names the firm and replies go to the firm. The client returns it with **Send back**, and the firm and `ADMIN_EMAIL` get a *Sections returned* email. Admin sees the firm's send-backs in the master view. Shared code: `functions/_intake_return.js`.

**Master view.** Admin → **Intake forms** shows every partner form (filter **Partner firms**) with the firm's name, licence and status, including forms still being filled. Admin can view and download everything (**Download complete ZIP**), unlock, delete documents or delete the form. Admin → **Partners** lists each firm with credits, links, forms, payments and the full credit history.

Tables (`partners`, `partner_sessions`, `partner_resets`, `partner_ledger`, `partner_payments`, `partner_settings`, plus partner columns on `intakes` and `intake_invites`) are created automatically. Partner sign-in uses its own cookie (`wp_p`), separate from client accounts.

## B2B Data Entry portal

Run `schema-b2b.sql` in the D1 console once. Documents use the same R2 bucket as resumes (`RESUMES` binding), under `b2b/`.

## Live chat

Run `schema-chat.sql` in the D1 console once. Replies happen in the admin dashboard under **Live chat** (it checks for new messages every 5 seconds while open, and shows an unread count on the tab and in the browser tab title). `ADMIN_EMAIL` gets an email for each new chat, every message sent outside live hours, and after 10 quiet minutes on an ongoing chat. If a visitor has left the page when you reply and they gave an email, your reply is emailed to them too. Both sides can share files (PDF, JPG, PNG, DOC, DOCX up to 10 MB; visitors up to 25 per chat), stored privately in the `RESUMES` R2 bucket under `chat/`. Visitors can only open files in their own conversation. Visitors can also leave a **voice note** (up to 2 minutes) from the mic button beside the chat button or inside the chat; it joins their conversation, emails `ADMIN_EMAIL` every time, and plays in the Live chat tab (with a download link). Same hours as chat: outside 8:00 to 23:00 an email is required. Recordings are stored in the same R2 bucket under `chat/` (`functions/api/chat-voice.js`). The site's `_headers` allow the microphone on workerpool.ca only. When you change `assets/chat.js`, bump the `?v=` number on its script tags (home, `/news/`, `/express-entry-2026/`). To change the hours, edit `CHAT_OPEN`/`CHAT_CLOSE` in `functions/_lib.js` and `OPEN`/`CLOSE` in `assets/chat.js`.

## Smart Tool (admin → Smart Tool)

Upload **one** document — a CV / resume or a client information sheet (PDF, scanned PDF, Word .docx, Excel .xlsx, text or a photo). The tool reads all of it and fills the fixed fields: date of birth (→ age), marital status and spouse, children, status in Canada, education (with Canadian study and ECA), IELTS / CELPIP / PTE Core / TEF / TCF scores, every job with dates and weekly hours, job offer, family in Canada, nomination and funds. Each field shows **From document** or **Needed**; anything the document doesn't say (e.g. no language test) is highlighted so you can ask the client and type it in.

- **NOC:** every job gets a NOC 2021 code. The page shortlists candidates from the 516 NOC unit groups and their example titles, then Workers AI picks the one that matches the duties (only from that shortlist). If it can't identify one, the job is highlighted: *“I couldn't identify the NOC for this job — punch the NOC manually.”*
- **Score:** CRS under the November 3, 2026 rules, the FSW 67-point grid, and a clear verdict for CEC, FSW and FST, compared with the latest draws (CEC, categories, PNP). Part-time work counts pro rata and overlapping jobs share the 30-hour cap; work while a full-time student or self-employed in Canada is excluded.
- **Predictions:** what each change does to the score (IELTS +0.5, CLB 7–10, French NCLC 5/7/9, 6–36 more months of work, second credential, master's, spouse's test, job offer, nomination, best language + work combination, and the risk of no ECA), plus a 36-month projection of the score with birthdays, experience milestones, the 10-year window and test expiry.
- Edits re-score instantly. **Print / save as PDF** gives a client-ready summary.

Scoring uses the Profile scanner's engine (`WPScan.engine()` in `admin/profile-scan.js`), so both tabs always agree. Reading needs the same Workers AI binding (`AI`) as the Profile Scanner; without it the tool still reads the date of birth, marital status and test scores from the text and you fill the rest. `functions/api/tools/smart-read.js` is admin-only and stores nothing.

## Profile Scanner

Needs a Workers AI binding: Pages project → Settings → Bindings → Add → **Workers AI** → Variable name `AI`. Save, then redeploy. Workers AI bills per use; one scan of 6 documents costs well under a cent, and the first 10,000 "neurons" a day are free.

**Payments ($9.99 CAD Scanner Pass: 30 days, up to 25 document reads, unlimited rescans).** The scanner only reads documents for visitors with a pass; the free example stays open to everyone.

1. Stripe dashboard → Developers → API keys → copy the **Secret key** (`sk_live_…`; use `sk_test_…` first to try it with Stripe's test card 4242 4242 4242 4242).
2. Pages project → Settings → Variables and Secrets → Add → Type **Secret** → Name `STRIPE_SECRET_KEY` → paste the key. Save and redeploy.
3. Optional: `STRIPE_TAX` = `on` to have Stripe Tax add GST/HST at checkout (turn on Stripe Tax and add your GST number in Stripe first).
4. Optional: `SCANNER_FREE` = `on` opens the scanner to everyone without a pass.

No webhook is needed: `functions/api/scanner/[[path]].js` confirms each payment with Stripe when the buyer returns. Buyers who lose access press **Already paid?** and get their link by email (needs `RESEND_API_KEY`). Promotion codes you create in Stripe work at checkout. The admin dashboard's **Scanner passes** tab shows sales, revenue and documents read, and **+ Free pass** creates a link that unlocks the scanner for a client. Passes live in the `scan_passes` table (created automatically): an ID, dates, amount and a document counter only. **Price and coupons:** admin dashboard → **Scanner passes**. **Change price** sets the website price (minimum $0.50; stored in the `scan_settings` table). **+ New coupon** creates a code with any discount from 1% to 100%, an optional use limit, expiry date and note; each coupon has a **Copy link** that opens the scanner with the discount applied (`/tools/profile-scanner/?coupon=CODE`). Coupons can be edited, paused, resumed or deleted, and a use is counted when its payment is confirmed (a 100% coupon unlocks without Stripe). Coupons and the admin price apply to website checkout only; the Android app's price is set in Google Play Console. The pass length and document limit are in `functions/_scanpass.js` (`PASS`).

## Android app (Google Play)

`android/` is a Trusted Web Activity: the app opens https://workerpool.ca full screen (package `ca.workerpool.app`), so every website change appears in the app straight away. GitHub Actions (`.github/workflows/android.yml`) builds it whenever `android/` changes, or on demand from the Actions tab → Android app → Run workflow.

- **Signing.** `android/upload-keystore.p12` is the upload key (alias `upload`). Add its password as the GitHub repository secret `ANDROID_KEYSTORE_PASSWORD` (Settings → Secrets and variables → Actions). With the secret set, each build publishes a GitHub release with the signed `.aab` (upload this to Play Console) and `.apk`. Keep a copy of the password and the key file somewhere safe; Google Play needs the same upload key for every update.
- **App links.** `/.well-known/assetlinks.json` (`functions/.well-known/assetlinks.json.js`) lists the upload key. After the first upload, copy Play Console → Test and release → App integrity → App signing key certificate → SHA-256 fingerprint into the Cloudflare variable `ANDROID_CERT_SHA256`. Without it, the app shows a browser address bar.
- **Google Play Billing.** Inside the app the Profile Scanner is sold through Google Play (in-app product `scanner_pass`, a one-time consumable) instead of Stripe. `POST /api/scanner/play` checks each purchase with the Google Play Developer API, issues the pass and consumes the purchase. It needs the Cloudflare secret `GOOGLE_PLAY_SERVICE_ACCOUNT` (the JSON key of a Google Cloud service account with the Google Play Android Developer API enabled, invited in Play Console → Users and permissions with "View financial data" and "Manage orders and subscriptions").
- **Store listing assets:** `android/store/icon-512.png` and `android/store/feature-graphic.png`. Account deletion link for the Data safety form: https://workerpool.ca/privacy/#delete-account

## Hot & New ticker

Run `schema-news.sql` in the D1 console once. Manage items in the admin dashboard under **Hot & New**: add (headline, summary, label Hot/New/Trending/Update, link, optional pin and auto-hide date), edit, **Archive** to take an item off the site, **Restore** to bring it back, and delete archived items for good. Until the first item is saved, the site shows 8 starter items about the November 2026 Express Entry changes; the **Add starter items** button saves them so you can edit or archive them. Pinned items lead the ticker; the rest are ranked by clicks weighted toward newer posts, and the two most-clicked items (10+ clicks) get a Trending label automatically. When you change `assets/ticker.js`, bump the `?v=` number on its script tags.

## Discussion forum

Run `schema-forum.sql` in the D1 console once. Members join on the forum with a username, email and password (or sign in with an existing WorkerPool account and pick a username the first time). They can sign in with either their username or their email. Moderate in the admin dashboard under **Forum**: review reports (each new report also emails `ADMIN_EMAIL`), pin, lock or hide topics, remove or restore posts, and ban members from posting. To add a category or a town, edit `functions/_forum.js`; never change an id that already has topics.

## Pathway Check tools

Run `schema-assessments.sql` in the D1 console once. Assessments a candidate agrees to share appear on the admin page under **Shared assessments**, and the first share from each candidate emails `ADMIN_EMAIL`.

To update draws or rules, edit `tools/src/prov_bc.js`, `prov_ab.js` or `prov_mb.js` (province data and scoring) or `tools/src/template.html` (shared form, Express Entry and RCIP), then run `python3 tools/src/build.py` and commit the regenerated `tools/*/index.html`.

## Flight Deal Finder (/tools/flights/)

Finds the cheapest way to fly between two cities: regular tickets, self-transfer routes through up to 10 hub airports (`HUBS` in `functions/_flights.js`), cheaper days within 3 days, nearby airports, and two one-ways instead of a return. Prices come from the Travelpayouts (Aviasales) Data API: fares Aviasales users found in the last 48 hours. Every "Book" link carries your partner marker, so bookings earn commission.

Setup (Cloudflare → Pages → Settings → Variables and secrets):

| Name | Type | What |
|---|---|---|
| `TP_TOKEN` | Secret | Travelpayouts API token (Travelpayouts → Profile → API token). Without it the tool says prices aren't switched on. |
| `TP_MARKER` | Text | Your Travelpayouts partner ID (marker), added to every booking link |
| `TP_MARKET` | Text | Optional. Aviasales market for prices, e.g. `ca` |
| `TELEGRAM_BOT_TOKEN` | Secret | Optional. Token from @BotFather. The webhook registers itself the first time the flight page loads. |

**Alerts** (`functions/api/flights/[[path]].js`, table `flight_alerts`, created automatically): people set an alert for a route and date, with an optional target price, and choose email (needs `RESEND_API_KEY`; the address must be confirmed), Telegram, or a notification on that phone or browser (Web Push, including in the Android app; the push keys are made once and kept in D1, no setup). Without a target, "a very good deal" means 15% under the price when the alert was set, and each later alert needs a further 5% drop. `.github/workflows/flights.yml` runs every 3 hours and calls `POST /api/flights/check` until every due alert is checked; each alert is checked at most every 3 hours, so the endpoint is safe to call by hand. Alerts stop after the travel date. Every alert has a manage link (`/tools/flights/?alert=…`) to stop it; Telegram users can send `/stop`.

## Email

- **Receiving** (admin@, hello@, privacy@workerpool.ca): handled by WorkerPool Mail (see below) — Email Routing's catch-all sends everything to the `workerpool-mail` Worker. Also add **noreply@workerpool.ca** (or turn on the catch-all) so any reply sent straight to that address still reaches you instead of bouncing.
- **Sending** (password resets, new-lead alerts): a free Resend account. Add workerpool.ca in Resend, add the DNS records it shows to Cloudflare, then create an API key.

## eSign (admin → eSign, /esign/)

Send any PDF (or JPG/PNG; several files are joined into one) to one or more people for electronic signature.

**Saved recipients.** Everyone a sender has added to an envelope before is remembered for that sender (admin and each subscriber separately; nobody sees another sender's people). In the builder, **Recent:** chips add a person in one click, and typing in a Name or Email box lists matching people (arrow keys + Enter, or click), filling both name and email. ✕ in that list removes someone from the saved list; they come back only if you add them to an envelope again. Built from `esign_recipients` (no extra copy of the data); removals are kept in `esign_contact_hide`.

**Sending.** Admin → eSign → **+ New envelope**: upload the document, add recipients (*Needs to sign* or *Receives a copy*), optionally tick **Set signing order** and give a signer an **access code** (tell it to them by phone/text), write a message, set expiry and reminder days, then pick a field (Signature, Initials, Date signed, Full name, Email, Text, Checkbox) and click the page to place it. Drag to move, corner to resize, Delete to remove. Drafts save automatically. **Send for signature** checks every signer has a Signature field.

**Signing.** Each signer gets a personal link. They agree to the Electronic Record and Signature Disclosure, enter the access code if one was set, confirm a 6-digit code emailed to them, then fill their fields and adopt a signature (typed in a script style or drawn). They can decline with a reason. With signing order, the next signer is emailed only after the previous one signs.

**Proof.** Every action (created, sent, opened, code sent, identity confirmed, disclosure accepted, signed, reminders, declines, voids) is stored with time, IP, approximate location and browser in `esign_events`; each event's SHA-256 includes the previous one, so any edit breaks the chain (shown in admin and on the verify page). When the last signer finishes, the fields are stamped onto the original PDF, every page gets *WorkerPool eSign Envelope ID*, a **Certificate of Completion** (summary, document hashes, each signer's signature, authentication, IP, times, full audit trail, the disclosure) is appended, the SHA-256 of the result is recorded and sealed (HMAC), and everyone, including copies and the sender, gets the signed PDF by email. Anyone can check a copy at `/esign/verify/` (the file is hashed in the browser, never uploaded). Note: this is an electronic signature with a tamper-evident audit trail; it is not a certificate-based (PKI/Adobe-trusted) digital signature.

**Managing.** The envelope view shows each recipient's progress with Resend, plus Remind everyone, Void (links stop working), Copy to new draft, Delete, and downloads of the signed PDF, the certificate and the original. Reminders and expiry run with the 3-hourly scheduled job (`/api/esign/tick`; also checked when a signer opens an expired link).

**Subscriptions (others using eSign).** People sign in at `/esign/` with a normal WorkerPool account and choose a plan. Admin → eSign → **Plans & offers**: plans (price CAD monthly/yearly, envelopes per period or unlimited, free trial days — 30 = first month free — and whether a card is needed when the trial starts), and offers: promo codes or **automatic** offers (free months, percent off for N months, or free access), with plan, max uses and last day. **Subscribers** lists everyone with status and usage; **Give free access** grants access to an account email until a date, with no Stripe. Trials apply once per account. Paid plans use Stripe Checkout subscriptions with `STRIPE_SECRET_KEY` (status is re-read from Stripe every 6 hours, no webhook needed); for **Manage billing** turn on the Customer portal in Stripe → Settings → Billing → Customer portal. Admin has no limits. Admin sees every subscriber's envelopes under Envelopes → *Sent by subscribers* (master view).

**Settings.** Uses `DB`, the `RESUMES` R2 bucket (files under `esign/`), `RESEND_API_KEY`. Optional: `ESIGN_SECRET` (secret for signing links and the seal; falls back to `ADMIN_KEY` — set it so changing the admin key doesn't break open links), `ESIGN_SENDER_NAME` (default "WorkerPool") and `ESIGN_SENDER_EMAIL` (default `ADMIN_EMAIL`) for envelopes sent by admin. Building the signed PDF needs more CPU than the Workers Free plan allows on long documents: if an envelope shows "Final PDF failed", move the project to Workers Paid and press **Rebuild signed PDF**. Tables are created automatically.

## Invoices — Gill Online (admin → Invoices ↗, /invoice/)

Admin page: **workerpool.ca/admin/invoices/**. Clients pay at **workerpool.ca/invoice/?t=…**

### Files (copy into the repo at the same paths)
- `admin/invoices/index.html` — admin tool (invoices, editor, GST/HST report, settings)
- `invoice/index.html` — client invoice / pay / receipt page (Download PDF button)
- `functions/api/_invoice-lib.js` — shared logic, email templates, Stripe
- `functions/api/admin/invoices.js` — admin API (x-admin-key)
- `functions/api/invoice.js` — client API (view, Stripe checkout, e-Transfer)
- `functions/api/invoice-open.js` — email-open tracking pixel
- `functions/api/invoice-webhook.js` — Stripe webhook
- `functions/api/invoice-cron.js` — automatic reminders

Database tables are created automatically on first use (no SQL to paste).

### Cloudflare settings it uses (already exist for WorkerPool)
- `DB` (D1), `RESEND_API_KEY`, `STRIPE_SECRET_KEY`, `ADMIN_KEY`; defaults come from `SITE_URL`, `ADMIN_EMAIL`, `MAIL_FROM`
- New, optional: `STRIPE_INVOICE_WEBHOOK_SECRET`

### One-time setup (from your phone)
1. Open /admin/invoices/ → **Settings**: add your e-Transfer email, GST/HST number, phone, and check “Notify me at”.
2. Stripe (optional but recommended): Dashboard → Developers → Webhooks → Add endpoint
   `https://workerpool.ca/api/invoice-webhook`, events `checkout.session.completed` and
   `checkout.session.async_payment_succeeded`. Copy the signing secret (`whsec_…`) into Cloudflare
   as `STRIPE_INVOICE_WEBHOOK_SECRET`. Without it, card payments are still confirmed when the client
   returns to the invoice page; the webhook covers clients who close the tab early.
3. Reminders run automatically every 3 hours (added to the existing eSign schedule).
4. The “from” address (default `Gill Online <billing@workerpool.ca>`) must be on a domain verified in Resend.

### How payments work
- **Card**: the client clicks Pay → exact-amount Stripe checkout → payment is recorded, the receipt is emailed and you're notified, all automatically.
- **e-Transfer**: the client sees your email + invoice number to use as the memo and taps “I've sent it” → you get an email → you click **Record payment** once the money lands → the receipt goes out automatically. (Banks don't offer an e-Transfer API, so this step can't be fully automatic.)

### Notifications you get
Email opened · invoice page viewed · card payment started · e-Transfer instructions opened · client says e-Transfer sent · payment received. Each is throttled to one email per 6 hours per type, per invoice; payments always notify.

## WorkerPool Mail (admin → Mail ↗, /admin/mail/)
A full mailbox for any @workerpool.ca address (info@, admin@, billing@ …): inbox per address, threads, attachments,
reply / reply all / forward, signatures, spam folder, blocked senders, search and new-mail alerts.
- **Receiving**: Cloudflare Email Routing → catch-all → *Send to a Worker* → `workerpool-mail` (code in `mail-worker/worker.js`,
  pasted into a Worker in the dashboard). The Worker posts each email to `/api/mail/inbound` with the `ADMIN_KEY`
  (set the same key as a Secret on the Worker). Optional `FORWARD_TO` on the Worker also forwards a backup copy to Gmail.
- **Sending**: Resend (`RESEND_API_KEY`) from any address listed in Mail settings; replies carry In-Reply-To/References so threads stay together.
- **Storage**: D1 tables `wm_messages`, `wm_settings`, `wm_contacts` (created automatically); bodies, raw .eml and attachments in R2 (`RESUMES`) under `mail/`.
- Images from the web are blocked until you tap *Show images*; HTML email is shown in a sandboxed frame with scripts off.

## Client history (admin → Client history)

A complete history for each client, in order: the client → each file's submission date and submission documents → a link to (or upload of) the complete submitted file → status updates → the response with its letter → documents issued (permits, visas, passports, request letters) with their expiry or due dates. Every change lands in the client's timeline, alongside your own notes.

- **Alerts** (dashboard at the top of the tab, a count on the tab, and one email each morning to `HISTORY_EMAIL` or `ADMIN_EMAIL`): permits and visitor records from 120 days before expiry, passports from 180 days, other documents from 90 days, request-letter deadlines (biometrics, medicals, documents, procedural fairness) from 14 days, files past their expected decision date, and a prompt to check each pending file's status every few weeks (21 to 60 days by type, adjustable per file). **Checked: no change** pushes the next prompt out; a newer permit of the same type silences the old one's alert.
- **Smart read**: uploaded PDFs are read in the browser for the document type, number, issue and expiry dates, application number, UCI, deadlines and the decision (approved, refused…), and the tool offers to update the file's status, application number and the client's UCI. Scanned PDFs and photos are read with Workers AI when the `AI` binding is connected (nothing is stored by the reading step).
- Files are stored privately in the `RESUMES` R2 bucket under `history/` (up to 50 MB each). Tables `fh_clients`, `fh_files`, `fh_docs`, `fh_events`, `fh_meta` are created automatically. The morning email rides on the cron Worker's 3-hourly call to `/api/esign/tick`, so no new schedule is needed.

## Client chats (admin → Chats, /c/…)

One private chat link per client for every discussion about their file. **+ New chat link** takes the client's name (phone, email and the file or service are optional), and gives a link like `workerpool.ca/c/…` to copy, WhatsApp or email. The client opens it without signing up; the chat always resumes where it was left.

- Both sides send messages, files (PDF, JPG, PNG, HEIC, Word, Excel, ZIP up to 25 MB) and voice notes (up to 5 minutes), and can voice call each other (browser-to-browser audio; the admin console must be open to receive a call).
- The link works until you **Turn off link**. **Turn link back on** restores it; **Replace link** issues a new link and stops the old one, keeping the history.
- Every chat stays in the Chats tab with its link. New messages show a count on the tab, a sound, a pop-up and (after **Turn on desktop alerts**) a desktop notification. Incoming calls ring on any tab.
- If the console isn't open, a client message or missed call emails `ADMIN_EMAIL` (at most every 10 minutes per chat). If the client gave an email and isn't on the chat, your reply emails them a note with their link (at most every 30 minutes).
- Tables (`cc_links`, `cc_msgs`, `cc_calls`, `cc_meta`) are created automatically. Files are stored privately in the `RESUMES` R2 bucket under `cchat/`. Calls use public STUN servers; add the optional TURN settings below for strict networks.

## Settings (Pages project → Settings → Variables and Secrets)

| Name | Type | Value |
|---|---|---|
| `ADMIN_KEY` | Secret | Your admin dashboard password |
| `RESEND_API_KEY` | Secret | API key from Resend |
| `ADMIN_EMAIL` | Text | Where new-lead alerts go, e.g. admin@workerpool.ca |
| `MAIL_FROM` | Text | `WorkerPool <noreply@workerpool.ca>` |
| `REPLY_TO` | Text | Optional. Where replies to site emails go (defaults to `ADMIN_EMAIL`), e.g. your personal email |
| `BULK_FROM` | Text | Optional. Sender for emails from the admin **Email** tab (default `WorkerPool <info@workerpool.ca>`) |
| `BULK_REPLY_TO` | Text | Optional. Where replies to those emails go (default: the `BULK_FROM` address) |
| `CARE_TEAM` | Text | Optional. Comma-separated names for **Signed by** in the Email tab (default list is in `functions/_templates.js`) |
| `RESEND_WEBHOOK_SECRET` | Secret | Signing secret (`whsec_…`) of the Resend webhook, for delivery receipts on emails from the Email tab |
| `GITHUB_TOKEN` | Secret | Lets **Latest draws → ↻ Refresh now** re-run the draw reader on demand. A fine-grained GitHub token (GitHub → Settings → Developer settings → Fine-grained tokens) for the `workerpool` repository only, with **Actions: Read and write**. Without it, use “Run on GitHub ↗” |
| `MAIL_ADDRESS` | Text | Optional but recommended. Business mailing address shown in the email footer (Canada's anti-spam law, CASL) |
| `ESIGN_SECRET` | Secret | Optional. Long random value for eSign signing links and document seals (defaults to `ADMIN_KEY`) |
| `TURN_KEY_ID` | Text | Optional. Cloudflare Realtime TURN key ID, so client-chat voice calls also connect on strict office and mobile networks |
| `TURN_KEY_API_TOKEN` | Secret | Optional. The API token for that TURN key |
| `HISTORY_EMAIL` | Text | Optional. Where the daily Client history alerts go (default `ADMIN_EMAIL`) |
| `SITE_URL` | Text | `https://workerpool.ca` |

Redeploy after changing settings.

## Next phases

- Delete and export tools on the admin page for privacy requests.


## Email to people who signed up (admin → Email)

The **Email** tab in the admin dashboard sends a message to anyone on the site's lists: all accounts, people who submitted (or didn't finish) the questionnaire, people who agreed to updates, forum members, Student Pool, B2B clients and employer interest. Tap a group to pick everyone in it, tick or untick people, write a subject and message (`{name}` becomes each person's first name), **Send me a test**, then send. Up to 4,000 people per send; past sends are listed with sent / failed / skipped counts and **Use again**.

Emails go through Resend (`RESEND_API_KEY`) from `info@workerpool.ca`, and replies come back to that inbox. Because `workerpool.ca` is already verified in Resend for `noreply@`, any address on the domain can send; make sure the SPF, DKIM (and ideally a DMARC `p=none` record) from Resend → Domains are in the DNS, or mail lands in spam. Each email has a plain-text and HTML version, a footer saying why they got it, and an unsubscribe link plus one-click `List-Unsubscribe` headers (required by Gmail and Yahoo). Unsubscribes (`/api/unsubscribe`, signed links) are stored in `email_unsubs` and always skipped; a person can be resubscribed only if they ask. Sends are logged in `email_campaigns`. Both tables are created automatically. Resend's free plan allows 100 emails a day and 3,000 a month; larger sends need a paid plan. Code: `functions/_mail.js`, `functions/api/unsubscribe.js`, admin routes `mail*`.

**Templates and personal emails.** The Email tab has 15 ready-made templates (welcome, unfinished profile, profile reviewed, missing details, missed call, Employer Match, licensed-consultant hand-off, Student Pool, B2B, employer interest, forum, check-in and a gentle "can't help right now"). Pick one, edit it for the person, and send. **Personal** style sends a plain email that reads like it was typed by a person: from "Name from WorkerPool <info@workerpool.ca>", signed with that name, "Care Team, WorkerPool" and the website, with no banner or bulk footer (unsubscribe still works through the email headers). **Newsletter** style keeps the branded layout and footer for group announcements. `{name}` is the person's first name and `{sender}` is the signer's first name. **Save as my template** keeps your own versions in the `email_templates` table. Edit the built-in templates and the care team names in `functions/_templates.js`.

**Sent emails and receipts.** Every email sent from the Email tab (tests included) is kept exactly as the person received it: from, to, reply-to, subject, the HTML version and the plain-text version (`email_sent` table). Under **Sent emails**, search by subject, person, email or signer, and press **View** to open the send: counts of sent / delivered / read / bounced, everyone it went to with their receipt, and each person's email shown as they see it. Opening an email in the admin never counts as a read.

- **Read receipts** work with no setup: each email has an invisible 1×1 image unique to it (`/api/mail-open`). The first open, the latest open and the number of opens are recorded. Reads are an estimate: people who block images aren't counted, and Apple Mail's privacy setting can show a read when the email was only downloaded.
- **Delivery receipts** come from Resend. In Resend → **Webhooks**, add `https://workerpool.ca/api/mail-events` with the events `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained` (and optionally `email.opened`, `email.clicked`), then put its signing secret in Cloudflare as `RESEND_WEBHOOK_SECRET` (`functions/api/mail-events.js`, signature-checked). Bounces show the reason, and anyone who marks an email as spam is unsubscribed automatically. The full history of each email is in `email_events`.

## Latest draws: refreshing by hand

The reader (`scripts/draws/core.mjs`, run by the `workerpool-cron` Worker; see "Hosting on Cloudflare only") checks official pages at 8 am, 2 pm and 8 pm Edmonton time. When a source fails (for example a government server timing out), the admin **Latest draws** tab shows it in red with its error:

- **↻ Refresh now** re-reads every source. **↻ Retry failed sources** (or *retry* next to one source, or **↻ Refresh** on the Sources view) re-reads only those; every other source keeps its last result. The tab shows progress and reloads by itself when the site has published the new scores, usually 2–4 minutes later.
- Pages that block automated readers (PEI, NL, Yukon, North Bay, Brandon) can't be refreshed automatically. Their **+ add** / **+ Add draw** buttons open the draw form already filled in with the province, program and official link, so you only type the date, stream, invitations and score.
- **↻ Refresh now** reads the pages right away inside Cloudflare, a few sources at a time, and shows each result.

No GitHub token needed any more.

## Study options matcher (Student Pool)

Admin → **Study options** holds WorkerPool's own catalog of schools and programs (`functions/_study.js`, tables in `schema-study.sql`, created automatically):

- **Schools**: starts with a list of public colleges, polytechnics and universities across Canada, all unticked. Tick **On ApplyBoard** for each school you can see in your ApplyBoard recruiter account. Only ticked schools are ever suggested.
- **Programs**: add from each college's official program page (level, field, intakes, tuition, IELTS/PTE/TOEFL/Duolingo, minimum marks, gap, PGWP, link), or paste many at once under **Import** (spreadsheet cells or CSV with a header row).
- **🎓 Find options** on a Student Pool profile ranks the programs against the student's highest education, marks (CGPA ×9.5), English scores and bands, study gap, backlogs, budget, intake, level and field. Each option shows ✅ / 🟡 / ⛔ checks. Tick the ones to send, then **Copy email** or **Open in email app**, and **Save to notes & mark “Options sent”**.

Applications are made by hand in ApplyBoard. The tool never logs in to, reads from or copies ApplyBoard (its recruiter terms forbid bots, scraping and sharing its content).

