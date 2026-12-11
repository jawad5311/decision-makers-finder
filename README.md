# Decision Makers Finder

This Manifest V3 browser extension and orchestrator toolkit collects LinkedIn decision-maker profiles for target websites, displays live progress in a dedicated **Log Window**, evaluates and ranks contacts using `decision-makers-finder-skill`, and syncs results to **Google Sheets** via OAuth 2.0.

## Manual Extension Workflow

1. Open any website and click **Start Search** (floating button on the page or in the extension popup).
   - Use the **Extension** switch in the popup to enable/disable extension functionality (turning it off stops all active runs), and the **Floating Button** switch underneath it to show or hide the floating page button without stopping the extension.
2. Each run gets its own isolated environment — its own dedicated Google search window and its own **Log Window** (`1120 × 820`) showing live activity logs and the collected table (`profile url`, `heading`, `title`, `description`) — so you can run multiple searches simultaneously.
3. All configured queries run sequentially in that run's Google search window immediately as each page finishes loading (no extra delay between queries).
   - If Google requests verification/CAPTCHA on any tab, other active tabs/runs still finish extracting their current page and pause advancing until the CAPTCHA is solved, then resume automatically.
4. Click **Settings…** to configure **Search Queries**, **Excluded Domains**, **AI Chat URL** (fallback: [`ai-url.txt`](ai-url.txt)), and **Skill Name**.
5. Click **Copy Data** or **Analyze Data** in the Log Window to send the collected CSV to your configured AI chat.

## Automated Orchestrator Workflow (Real Chrome Background + Google Sheets)

Use the **`decision-makers-orchestrator`** skill (or run the scripts directly) to automate the entire pipeline from a company URL:

1. **Background Search in Real Chrome** ([`orchestrator/run-search.mjs`](orchestrator/run-search.mjs)):
   - Triggers your installed Chrome extension via a loopback bridge (`127.0.0.1`) and immediately closes the trigger tab.
   - Opens a **minimized** window in your real Chrome session so your active work is undisturbed.
   - Automatically restores and **focuses** the Chrome window if a Google CAPTCHA/verification appears, then re-minimizes and continues once you complete it.
   - Saves collected `profileUrl`, `heading`, `title`, and `description` rows into `orchestrator/runs/`.
2. **Profile Evaluation** ([`.agents/skills/decision-makers-finder-skill/SKILL.md`](.agents/skills/decision-makers-finder-skill/SKILL.md)):
   - Evaluates supplied data first, stops early once 3–4 Tier 1–8 decision makers are confirmed, verifies uncertain profiles via Google search when needed, and dynamically explores the company website/sitemap only if fewer than 3 confirmed matches exist.
3. **Google Sheets OAuth Sync** ([`orchestrator/google-sheets.mjs`](orchestrator/google-sheets.mjs)):
   - Reads the target spreadsheet URL from [`google-sheet-url.txt`](google-sheet-url.txt) (supports `#gid=<tab-id>` to target a specific tab).
   - Uses Google OAuth 2.0 (PKCE + refresh token) and deduplicates rows by `(domain/company + LinkedIn URL)`.

### One-Time Setup for Automated Google Sheets Sync

1. **Reload the extension** in `chrome://extensions` after pulling updates.
2. **Paste your Google Sheet URL** into [`google-sheet-url.txt`](google-sheet-url.txt).
3. **Create a Desktop OAuth client in Google Cloud Console:**
   - Enable the **Google Sheets API**.
   - Configure the OAuth consent screen (External / Testing) and add your Google account under **Test users**.
   - Create an **OAuth client ID** → **Desktop app**, download the JSON, and save it as `oauth/client_secret.json` (see [`oauth/client_secret.example.json`](oauth/client_secret.example.json); `oauth/client_secret.json` and `oauth/token.json` are gitignored).
4. **Authorize once:**
   ```powershell
   node orchestrator/google-sheets.mjs auth
   node orchestrator/google-sheets.mjs status
   ```
5. **Run a background search manually (or invoke the `decision-makers-orchestrator` skill):**
   ```powershell
   node orchestrator/run-search.mjs --domain harringtonstarr.com
   node orchestrator/google-sheets.mjs append --input orchestrator/runs/harringtonstarr.com-evaluated.json
   ```

## Tests

```powershell
node --test tests/background.test.cjs tests/content.test.cjs tests/orchestrator.test.mjs
```

## Upload a decision maker to GoHighLevel

To upload the pending decision makers for one channel from the configured Google Sheet, run:

```powershell
node orchestrator/google-sheets.mjs upload-crm --channel-url "@examplestudio"
```

The command reads matching `Decision Maker` rows and writes `GHL Contact ID` after each successful upload and opportunity link. It skips rows with an existing CRM ID and reports row numbers that need a valid email or phone. Research and ordinary Sheets sync run separately.

Run the CRM uploader once per contact with Node.js 20 or later.

    node orchestrator/upload-contact.mjs path/to/contact.json

Supply the channel name and handle exactly as used by YouTube Utilities. The contact must have an email or phone.

    {
      "channelName": "Example Studio",
      "handle": "@examplestudio",
      "contact": { "firstName": "Sam", "email": "sam@example.com" }
    }

The uploader searches **YouTube Channel Outreach** for the exact title **Example Studio - @examplestudio**, then upserts the person. If the card exists, the person is added under **Additional Contacts** while the primary contact stays in place. Otherwise it creates an open card under **Shortlisted Channel** with the person as primary. The command prints the contact ID, opportunity ID, and whether it created the opportunity. Other code can call the exported `uploadDecisionMaker` function with the same input.
