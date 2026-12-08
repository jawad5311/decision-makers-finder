---
name: decision-makers-orchestrator
description: End-to-end decision-maker research orchestrator. Takes one or more company URLs, runs Google LinkedIn searches in the user's real Chrome browser in the background (auto-focusing Chrome only if Google CAPTCHA appears), evaluates and ranks profiles using decision-makers-finder-skill, displays the final ranked tables, and appends results to the Google Sheet configured in google-sheet-url.txt via OAuth.
---

# Decision Makers Orchestrator

Automate the complete decision-maker research pipeline for a target company URL (or list of company URLs) without interrupting the user's active work, and sync the evaluated results to Google Sheets (do **not** upload to CRM).

## Prerequisites

Before running, the project workspace (`decision-makers-finder`) provides:
- The unpacked Chrome extension loaded in the user's real Chrome browser (reloaded after extension updates).
- `orchestrator/run-search.mjs` — triggers the Chrome extension via a loopback bridge to run Google searches in a minimized real-Chrome window.
- `orchestrator/google-sheets.mjs` — handles Google OAuth 2.0 authorization and Google Sheets API v4 appends.
- `google-sheet-url.txt` — contains the target Google Sheet URL (optional `#gid=<tab-id>` to select a tab).
- `oauth/client_secret.json` and `oauth/token.json` — Google Desktop OAuth credentials and saved refresh token (both gitignored).

## Step 0: Preflight check (Google Sheets & target normalization)

1. Normalize each supplied company input to a clean domain (for example, `https://www.harringtonstarr.com/about` -> `harringtonstarr.com`).
2. Check Google Sheets readiness:
   ```powershell
   node orchestrator/google-sheets.mjs status
   ```
3. Interpret the JSON status:
   - If `ready` is `true`, proceed directly to Step 1.
   - If `oauthClientConfigured` is `true` and `oauthAuthorized` is `false`, ask the user if they want to authorize now or run `node orchestrator/google-sheets.mjs auth` so they can sign in via Google OAuth in their browser.
   - If `sheetUrlConfigured` is `false` or `oauthClientConfigured` is `false`, inform the user what is missing (`google-sheet-url.txt` and/or `oauth/client_secret.json`)—you may still run Steps 1–2 so the research output is delivered immediately, then sync to Google Sheets once configured.

## Step 1: Run background Google search in real Chrome

Execute the local Chrome runner bridge for the normalized domain:

```powershell
node orchestrator/run-search.mjs --domain <domain>
```

Optional flags when requested by the user:
- `--query "<query>"` (repeatable) or `--queries "<q1>;;<q2>"` or `--queries-file <path>` — override the extension's saved Settings queries.
- `--linkedin true|false` — override the extension's LinkedIn query toggle.
- `--window-state normal` — keep the background search window unfocused instead of minimized.
- `--open-monitor` — also open the extension Log Window.

### What happens automatically
- Opens a brief loopback trigger tab (`127.0.0.1`) in the user's **real Chrome** session, hands off the job to the extension, and immediately closes the trigger tab.
- Runs all search queries sequentially in a **minimized** Chrome window using the user's real Chrome session so their active work is undisturbed.
- Extracts `profileUrl`, `heading` (`h3.LC20lb`), `title` (`div.YrbPuc`), and `description` (`div.VwiC3b`) for every LinkedIn result.
- **CAPTCHA handling:** If Google shows `/sorry/` or a CAPTCHA challenge, the extension automatically restores and focuses the Chrome search window so the user can solve it, and prints a `[DMF] CAPTCHA / VERIFICATION NEEDED` message. **Never attempt to bypass a CAPTCHA.** Wait for the user to complete verification in Chrome; once solved, the extension re-minimizes the window and finishes the remaining queries.
- Saves the collected JSON and CSV into `orchestrator/runs/` and prints the full JSON payload to stdout.

## Step 2: Evaluate and rank collected profiles (`decision-makers-finder-skill`)

Load and strictly follow `decision-makers-finder-skill` (`.agents/skills/decision-makers-finder-skill/SKILL.md`) using the target company domain/name and the `savedRows` (`profileUrl`, `heading`, `title`, `description`) returned in Step 1:

1. **Provided data first:** Classify all collected rows using `heading`, `title`, and `description`. Confirm Tier 1–8 target-company matches and reject/omit explicit other-company profiles. Stop immediately once **3 to 4** Tier 1–8 matches are confirmed.
2. **Search verification for remaining uncertain supplied profiles:** Only if fewer than 3 confirmed matches exist, verify remaining unknown supplied profiles individually using their LinkedIn URL and person name (from `heading`/snippet or parsed from the LinkedIn URL slug). Stop immediately once 3 to 4 Tier 1–8 matches are confirmed.
3. **Dynamic company website & sitemap exploration:** Only if still fewer than 3 confirmed matches exist after Steps 1 and 2, dynamically explore the official company website and sitemap (no hardcoded paths) to locate team/leadership pages and extract names, designations, and LinkedIn profile URLs.
4. Omit all rejected/unrelated profiles. Keep **Confirmed ranked matches** sorted strictly by Tiers 1–8, and place any company-linked non-priority or unresolved profiles (when fewer than 3 confirmed matches exist) in **Unconfirmed profiles** using the exact same table columns.

## Step 3: Update Google Sheet (`google-sheets-sync-skill`)

Do **not** push anything to a CRM. Update the configured **Google Sheet** only:

1. Write the evaluated output to `orchestrator/runs/<domain>-evaluated.json` using this JSON schema:
   ```json
   {
     "channelUrl": "https://www.youtube.com/@TargetChannel",
     "company": "Target Company Name",
     "domain": "example.com",
     "confirmed": [
       {
         "rank": 1,
         "tier": 1,
         "person": "Jane Smith",
         "linkedinUrl": "https://www.linkedin.com/in/jane-smith/",
         "relevantTitle": "Chief Marketing Officer",
         "relevancy": "Decision Maker",
         "verification": "Confirmed from supplied data",
         "linkAnalysis": "Heading and title state CMO at Target Company Name."
       }
     ],
     "unconfirmed": [
       {
         "rank": "—",
         "tier": "—",
         "person": "Alex Reed",
         "linkedinUrl": "https://www.linkedin.com/in/alex-reed/",
         "relevantTitle": "Chief Operating Officer",
         "relevancy": "Decision Maker",
         "verification": "Unconfirmed",
         "linkAnalysis": "Listed on target website as COO; outside the 8-tier priority list."
       }
     ]
   }
   ```
   - Include `channelUrl` whenever a YouTube channel URL is provided so the sync script locates the channel's existing row(s) in `YouTube Channel Link` (otherwise it falls back to matching `Website`).
   - By default, only `confirmed` contacts are synced to the sheet.
2. Sync the confirmed contacts to the Google Sheet configured in `google-sheet-url.txt`:
   ```powershell
   node orchestrator/google-sheets.mjs sync --input orchestrator/runs/<domain>-evaluated.json
   ```
   - Finds all existing rows for the channel, matches existing contacts by `LinkedIn` URL (updating matched rows in place without overwriting emails/phones/channel columns), and inserts new rows directly underneath the channel block for unmatched contacts (extracting First/Last Name from the LinkedIn URL slug if a name is unavailable).
   - Populates `First Name`, `Last Name`, `Relevancy` (`Decision Maker` or `Relevant`), `Title / Role`, `Business Name`, `YouTube Channel Link`, `Subscribers`, `Website`, `Country`, `LinkedIn`, and `Lead Type` (leaving all other columns blank for now).

## Step 4: Present final output to the user

Return:
1. The exact **Confirmed ranked matches** markdown table (and **Unconfirmed profiles** table when applicable) required by `decision-makers-finder-skill`.
2. A concise **Google Sheet sync summary**:
   - Spreadsheet title and tab name
   - Rows added and duplicates skipped
   - Clickable Google Sheet URL (or exact setup action needed if Sheets OAuth / `google-sheet-url.txt` was not configured yet).

## Batch runs (multiple company URLs)

When the user supplies multiple company URLs, process them **sequentially** (one company at a time so Chrome runs stay isolated and clean), evaluating and appending each company to the Google Sheet before moving to the next.
