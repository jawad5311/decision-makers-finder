---
name: decision-makers-finder-skill
description: Dynamically explore the company website and sitemap first to find decision makers and their LinkedIn URLs, run targeted Google searches for website-discovered people missing LinkedIn URLs, fall back to Decision Makers Finder extension / supplied LinkedIn records only when fewer than three confirmed priority matches exist, omit unrelated contacts, and rank confirmed matches by role priority.
---

# Decision Makers Finder

Find, verify, and rank decision makers for a target company strictly in this **website-first** priority order:

1. **Company website & sitemap first (dynamic, no hardcoded paths):** Always start by exploring the target company's official website and sitemap (when a website is available). Inspect all available links on the website to locate team, leadership, about, or staff pages, and fetch/inspect those pages—including pagination, linked staff bio pages, and HTML/DOM anchor/icon links—to extract each person's **name**, **designation**, and **LinkedIn profile URL**. As soon as **3 to 4** priority-designation (Tier 1–8) matches are confirmed **with their LinkedIn URLs already found on the website**, **stop immediately**—do not run Google person searches and do not run the Decision Makers Finder Chrome extension.
2. **Targeted Google search for website-discovered people missing LinkedIn URLs:** Only if fewer than 3 confirmed priority-designation matches with LinkedIn URLs exist after Step 1, take the relevant people discovered on the website whose LinkedIn URL was not linked on the page and run a Google search to find each person's LinkedIn URL (`"<person name>" <title> linkedin` and `"<person name>" "<company name>" linkedin` as fallback). Evaluate the returned LinkedIn profiles against the target company and shortlist confirmed matches. As soon as **3 to 4** priority-designation (Tier 1–8) matches are confirmed (combining Steps 1 and 2), **stop immediately**—do not run the Decision Makers Finder Chrome extension designation search.
3. **Decision Makers Finder extension / supplied LinkedIn records (fallback):** Only if **fewer than 3** confirmed priority-designation (Tier 1–8) matches exist after Steps 1 and 2 (including when no prospects are found on the website, or when the caller directly supplies extension records without a website), evaluate the Decision Makers Finder extension's designation-search results (or supplied LinkedIn profile records):
   - Confirm target-company matches whose current titles match the 8-tier designation list, and reject/omit profiles explicitly linked to other companies. Stop immediately once **3 to 4** Tier 1–8 matches are confirmed.
   - If still fewer than 3 confirmed matches exist, verify remaining Unknown/unconfirmed supplied profiles individually via a quick Google search using their **LinkedIn profile URL** and **person name** (parsed from the heading/snippet or LinkedIn URL slug). Stop immediately once **3 to 4** priority-designation matches are confirmed.

Do not use a LinkedIn connector. The confirmed output may contain only contacts whose titles match the 8-tier designation list (plus verified secondary relevant contacts with Tier `—` only when fewer than 3 Tier 1–8 matches exist). After the confirmed list, show other people connected to the company or unresolved contacts only in a clearly labeled **Unconfirmed profiles** section using the same table format as confirmed matches. Reject contacts confirmed unrelated and omit them from the final output. Keep confirmed matches ordered by the role priority below.

## Inputs

Accept a target company name, official company website (preferred), and optionally one or more candidate records from the Decision Makers Finder extension. Each supplied record may contain:

- LinkedIn profile URL
- Google search heading (`heading` / `h3`, e.g., `Chris Marais - Head of Marketing & Communications`)
- title or headline (`title` / `div.YrbPuc`)
- Google search description (`description` / `div.VwiC3b`)
- person name, when available
- official company website

Parse plain text, tables, CSV-like rows, and JSON. Do not silently discard a contact because role or company evidence is missing. Preserve each usable LinkedIn URL, normalizing only surrounding punctuation or a missing `https://`. Deduplicate identical LinkedIn URLs and merge their evidence before evaluating them.

## Step 1: Official company website & sitemap research (First Priority)

Always run this step **first** whenever an official company website is available. Do **not** rely on hardcoded URL paths:

1. **Explore the website dynamically to locate team/people pages:**
   - Start at the official company website URL (homepage) and inspect **all links available on the website** (header navigation, menus, footer links, and internal page links).
   - Also inspect the site's sitemap (e.g., XML sitemap referenced from the site or `robots.txt`, including sub-sitemaps) when available.
   - Evaluate the discovered links and identify every URL likely to list team members, leadership, staff, founders, hosts, departments, authors, or company contacts.
   - If the website blocks direct fetching or hides navigation behind client-side scripts, use a Google `site:<domain>` search to discover those team/about/leadership page URLs.
2. **Fetch candidate pages and extract LinkedIn URLs from HTML/DOM:**
   - Fetch or open every candidate page you identified—including pagination and linked individual staff bio pages—rather than relying only on plain text or search-engine summaries.
   - For each person card or profile block, inspect all anchor/icon links (`<a href="...linkedin.com/in/...">`, social icons next to the person's name, or links inside their individual bio page) so you capture all three fields:
     - **Person name**
     - **Designation / title**
     - **LinkedIn profile URL** (whenever linked on the card or bio page), along with the website page URL and company-link wording.
3. **Prioritize the 8-tier designation list and check early stop:**
   - First shortlist people whose designations match the 8-tier primary designation list **and** whose LinkedIn URL (`linkedin.com/in/...`) was found directly on the website.
   - **Early stop check:** As soon as **3 to 4** contacts matching the primary 8-tier designation list are confirmed **with their LinkedIn URLs already found on the website**, **stop immediately**—skip Step 2 (Google person searches) and Step 3 (Decision Makers Finder extension search).
   - Otherwise, keep all relevant website-discovered people whose LinkedIn URLs were missing and proceed to Step 2. If fewer than 3 priority-designation contacts appear on the website, also collect other key people involved with the business from the website (e.g., Producer, Show Manager, Podcast Host, COO) for Step 2 / **Unconfirmed profiles**.

## Step 2: Targeted Google search for website-discovered people missing LinkedIn URLs

Run this step when fewer than 3 confirmed Tier 1–8 matches with LinkedIn URLs were found in Step 1 and there are relevant website-discovered people whose LinkedIn URL was not linked on the website:

- Prioritize website-discovered people matching the 8-tier designation list first; if fewer than 3 Tier 1–8 candidates exist on the website, also look up key operational/podcast roles (such as `Producer`, `Show Manager`, or `Host`).
- For each person, run a **real Google search** using `"<person name>" <title> linkedin` (and `"<person name>" "<company name>" linkedin` as fallback) — using `orchestrator/run-search.mjs --domain <domain> --raw-queries --queries "<Person Name> <Title> linkedin;;<Person Name> <Company Name> linkedin"` in real Chrome whenever available rather than relying solely on summary web search (which often omits LinkedIn `/in/` URLs).
- Evaluate the returned Google LinkedIn results against the target company/podcast:
  - If a matching LinkedIn profile (`linkedin.com/in/...`) is confirmed for the target company, **shortlist** the person in **Confirmed ranked matches** (Tier 1–8 for priority designations; or ranked after Tier 1–8 with Tier `—` as a confirmed secondary/relevant contact when fewer than 3 Tier 1–8 matches exist, with `Relevancy` set to `Decision Maker` or `Relevant` as appropriate and `Verification` set to `Verified by Google search`). Note: when syncing to Google Sheets, only `Decision Maker` contacts are uploaded automatically; `Relevant` contacts are shown in the output table on-screen only.
  - If no matching LinkedIn profile is confirmed after searching Google, include the person in **Unconfirmed profiles** with `LinkedIn URL` set to `Not found` (never put a company website URL in the `LinkedIn URL` column — put the website bio/about page URL in **Link analysis** only).
- **Early stop check:** As soon as **3 to 4** priority-designation (Tier 1–8) matches are confirmed (combining Step 1 and Step 2), **stop immediately**—do **not** run Step 3 (the Decision Makers Finder Chrome extension designation search).

Do not treat generic mentions, event attendance, clients, candidates, authorship, or search-result appearance as employment evidence. A website contact with a company connection but no confirmed LinkedIn match belongs in **Unconfirmed profiles** with `LinkedIn URL = Not found`, not rejected.

## Step 3: Decision Makers Finder extension search & supplied profile evaluation (Fallback)

Run this step **only** when **fewer than 3** confirmed priority-designation (Tier 1–8) matches exist after Steps 1 and 2 (including when no prospects were found on the website, or when pre-collected extension records are supplied directly without a website).

### 3A. Evaluate extension / supplied records first

Classify every supplied profile before doing any extra lookups (merging and deduplicating with any profiles already found in Steps 1–2):

- **Confirmed target-company link:** Mark a profile **Confirmed** for company-link purposes when its supplied heading, title, or description clearly connects the person to the target company (explicit current employer, exact company/brand name, company website, or unmistakable company-specific wording). Keep the profile and use the supplied evidence in the final link analysis. Do not run Google verification on it if both company link and qualifying designation are already confirmed.
- **Confirmed other-company profile:** Mark a profile **Rejected - other company** when its supplied heading, title, or description explicitly connects the person to a different company. Reject and omit it from the final output. Do not run Google verification on it unless the user separately asks to recheck rejected profiles.
- **Unknown or unconfirmed supplied profile:** Mark a profile **Unknown** when the company connection or qualifying designation cannot be established from the supplied data (missing/incomplete title or description, generic title, ambiguous company reference).
- **Early stop check:** If **3 to 4** Tier 1–8 matches are now confirmed (combining Steps 1, 2, and 3A), **stop immediately** and skip Step 3B.

### 3B. Google search verification for remaining uncertain supplied profiles

Do **not** use a LinkedIn connector. Only if fewer than 3 confirmed Tier 1–8 matches exist after Step 3A, verify each remaining Unknown or unconfirmed supplied profile individually via a quick Google search HTTP request (or web search) using:

- the supplied **LinkedIn profile URL** and the **person name** (extracted from supplied text or parsed from the LinkedIn URL slug per **Name and evidence handling**), plus `<target company name>` and `LinkedIn` when helpful.

For each Google search result, compare the supplied LinkedIn URL, person name, target company, and designation/title against the 8-tier priority designation list and assign one outcome:

- **Verified by Google search (shortlist):** Connects the matching LinkedIn profile to the target company **and** confirms a current designation matching the 8-tier priority list. Shortlist in **Confirmed ranked matches**.
- **Skip / Rejected - mismatch:** Points to another company, does not connect the person to the target company, or does not match a qualifying designation. Skip and omit confirmed unrelated profiles from the output.
- **Unconfirmed / Unknown - cannot verify:** No clear target-company confirmation or mismatch is returned. Keep for **Unconfirmed profiles** if fewer than 3 confirmed matches are reached.

- **Early stop check:** As soon as **3 to 4** priority-designation matches are confirmed, **stop immediately** and skip all remaining lookups.

Do not claim that a search result proves more than the returned data supports. Record the source evidence in the link analysis.

## Role priority and sorting

After filtering and verification, select up to 3 or 4 confirmed contacts whose current titles match the following primary tiers. As soon as 3 to 4 primary contacts are confirmed, stop further lookups and skip non-matching contacts. Preserve input order within the same tier. Website-confirmed, Google-verified, and extension-supplied profiles join the primary shortlist when their role is confirmed.

1. Chief Marketing Officer or CMO
2. Chief Marketing & Communications Officer or Chief Marketing and Communications Officer
3. VP of Marketing or Vice President of Marketing
4. Head of Marketing, Head of Marketing & Communications, Head of Marketing and Communications, or Head of Marketing Communications
5. Marketing Director, Director of Marketing, or Digital Marketing Director
6. Marketing Manager, Digital Marketing Manager, or Content Marketing Manager
7. Founder, Co-Founder, or Owner
8. CEO, Chief Executive Officer, or President

Treat harmless capitalization, punctuation, and common abbreviations as equivalent. Match title meaning rather than a keyword alone. If a person has multiple supplied or verified titles, use the highest-priority relevant current title. Do not promote an unrelated or junior role into a higher tier merely because it contains the word marketing.

### Title formatting
Always write **Relevant title** as a **short, natural, single role title** (typically **1–2 words**, e.g., `Host`, `Podcast Host`, `Owner`, `Founder`, `CEO`, `CMO`, `Producer`, `Marketing Director`, `Marketing Manager`, `Head of Marketing`). **Never** combine or slash multiple titles together (for example, do not write `Podcast Host & Producer / Owner` or `Founder / CEO`). Choose the single title that best and most naturally represents the person's primary role.

## Output eligibility

Only the primary designation list may appear in the confirmed ranked table (except verified secondary relevant contacts with Tier `—` when fewer than 3 Tier 1–8 matches exist). Do not promote a generic Vice President, Chief Customer Officer, COO, Associate Vice President, or other related role into the confirmed table unless it also matches a listed designation. For **podcast channels**, a **Podcast Host** who is also evidenced as the **Founder, Co-Founder, Owner, Creator, or Executive Producer** of an independent/creator-led podcast qualifies as Tier 7 (Founder / Co-Founder / Owner); a company-employed or media-network **Podcast Host / Host / Presenter** with no ownership or marketing-leadership title belongs in **Unconfirmed profiles** (when fewer than 3 confirmed priority matches exist). When fewer than 3 confirmed priority matches exist, place those company-linked people after the confirmed table under **Unconfirmed profiles**, even when the company connection is confirmed, and state the person's role, LinkedIn URL (if found), evidence, and the reason the contact is not a confirmed designation match.

## Name and evidence handling

Determine each person's name using this priority order:

1. **Primary source:** Use the person's name when it is explicitly supplied or visible on the company website, search heading (`h3`), title, description, or Google search result.
2. **LinkedIn URL slug fallback:** Whenever no explicit name is available from the website, supplied data, or search result, inspect the LinkedIn profile URL slug (since LinkedIn slugs typically contain the person's first and last name—for example, `linkedin.com/in/jane-smith-123456/` → `Jane Smith`, stripping trailing numeric/alphanumeric profile IDs and separating hyphens or concatenated names into a readable name) and use that extracted name for Google search queries and output.
3. **Final fallback:** Use `Name unavailable` only if the LinkedIn URL slug itself is opaque or generic and cannot reasonably be parsed as a person's name.

Do not invent titles, company affiliations, employment dates, LinkedIn URLs, or search results. Distinguish current employment from former employment, education, recruiting, consulting, and similarly named companies. A former role does not count as a current target-company confirmation unless the evidence clearly indicates that it is current.

## Relevancy classification

For every retained contact (in both **Confirmed ranked matches** and **Unconfirmed profiles**), evaluate **Relevancy** and choose strictly between two values:

- **`Decision Maker`**: The person has real authority / power to make decisions over marketing, partnerships, vendor selection, or business strategy (for example: Founder, Co-Founder, Owner, CEO, President, CMO, Chief Marketing & Communications Officer, VP of Marketing, Head of Marketing, Marketing Director / Director of Marketing, a solo marketing lead at a small business with clear decision-making authority, or an independent/creator-led Podcast Host who is also the Founder, Owner, Creator, or Executive Producer).
- **`Relevant`**: The person is connected to the target company or its marketing/content team, but appears to be an assistant, coordinator, specialist, associate, subordinate reporting under a senior decision maker, a company-employed or media-network Podcast Host / Presenter without ownership or marketing-leadership authority, or otherwise does not hold decision-making power.

## Output

Show **only** confirmed matches and unconfirmed profiles. **Do not** show an **Excluded profiles** section in the output—omit all rejected/unrelated profiles.

Return confirmed retained profiles in the eight-tier order under **Confirmed ranked matches** using this table:

| Rank | Tier | Person | LinkedIn URL | Relevant title | Relevancy | Verification | Link analysis |
|---:|---:|---|---|---|---|---|---|

For **Relevancy**, use `Decision Maker` or `Relevant` per **Relevancy classification**.

For **Verification**, use `Confirmed from company website`, `Verified by Google search`, or `Confirmed from supplied data`.

For **Link analysis**, briefly state the exact company website evidence, Google search evidence, or supplied wording that connects the person to the target company. For website-discovered contacts whose LinkedIn URL was found via Google search, cite both the website page and the Google search match.

After the confirmed table, include **Unconfirmed profiles** when applicable (covering company-linked contacts outside the priority designation list, website-discovered contacts without a confirmed LinkedIn match, and unresolved contacts when fewer than 3 confirmed matches exist). Format **Unconfirmed profiles** using the **exact same table columns** as **Confirmed ranked matches**:

| Rank | Tier | Person | LinkedIn URL | Relevant title | Relevancy | Verification | Link analysis |
|---:|---:|---|---|---|---|---|---|

For unconfirmed rows:
- Use `—` for **Rank** and **Tier** when unranked or outside the priority list.
- Include the **Person** name (from website, supplied data, search, or parsed from the LinkedIn URL slug), or `Name unavailable` only if unparseable.
- Include the **LinkedIn URL** ONLY when a verified `linkedin.com/in/...` profile URL is available; otherwise write `Not found` (never place a company website URL in the **LinkedIn URL** column — record website page URLs in **Link analysis** only).
- Include the **Relevant title** when available, or `Title unavailable`.
- Include **Relevancy** (`Decision Maker` or `Relevant`).
- Use `Unconfirmed` (or `Unknown - cannot verify`) for **Verification**.
- In **Link analysis**, state the website, Google search, or supplied evidence and the remaining limitation (or explain why the contact is outside the priority list). Never present unconfirmed profiles as confirmed matches.

## Sample completed output

Target company: Example Media Ltd

**Confirmed ranked matches**

| Rank | Tier | Person | LinkedIn URL | Relevant title | Relevancy | Verification | Link analysis |
|---:|---:|---|---|---|---|---|---|
| 1 | 1 | Jane Smith | https://www.linkedin.com/in/jane-smith/ | CMO | Decision Maker | Confirmed from company website | Listed as CMO on examplemedia.com/team with her LinkedIn profile linked directly on her bio card. |
| 2 | 4 | Omar Khan | https://www.linkedin.com/in/omar-khan/ | Head of Marketing | Decision Maker | Verified by Google search | Listed as Head of Marketing on examplemedia.com/team without a LinkedIn link; targeted Google search returned his matching LinkedIn profile at Example Media Ltd. |
| 3 | 6 | Maya Lin | https://www.linkedin.com/in/maya-lin/ | Marketing Manager | Relevant | Confirmed from supplied data | Extension designation search returned her LinkedIn profile as Marketing Manager at Example Media Ltd; reports under Head of Marketing. |

**Unconfirmed profiles**

| Rank | Tier | Person | LinkedIn URL | Relevant title | Relevancy | Verification | Link analysis |
|---:|---:|---|---|---|---|---|---|
| — | — | David Patel | https://www.linkedin.com/in/david-patel/ | Chief Operating Officer | Decision Maker | Unconfirmed | Listed on examplemedia.com/team as COO with linked LinkedIn URL; outside the eight-tier priority designation list. |
| — | — | Alex Reed | Not found | Founder | Decision Maker | Unconfirmed | Listed on examplemedia.com/about as Founder; no matching LinkedIn profile was found via targeted Google search. |

## Quality checks

1. Confirm the official company website and its available links/sitemap were dynamically explored **first** (without relying on hardcoded paths) to locate team/leadership/staff pages and inspect their live HTML/DOM—including pagination, linked bio pages, and LinkedIn anchor links next to each person—and that all subsequent steps were skipped if 3 to 4 priority-designation matches with LinkedIn URLs were already confirmed on the website.
2. Confirm that for website-discovered people missing LinkedIn URLs, targeted Google searches were run per person to find their LinkedIn URL, stopping immediately (and skipping the Decision Makers Finder extension) as soon as 3 to 4 priority-designation matches were confirmed.
3. Confirm that the Decision Makers Finder extension designation search (and any per-profile Google verification of uncertain supplied rows) was run **only** when fewer than 3 priority-designation matches were confirmed after Steps 1 and 2.
4. Confirm no LinkedIn connector was used and no Excluded profiles section appears in the output.
5. Confirm website-confirmed, Google-verified, and extension-supplied matches are sorted strictly by Tier 1 through Tier 8, preserving order within ties, and unconfirmed contacts appear afterward in the same table format.
6. Confirm every link analysis states the evidence used and avoids speculation.
7. Confirm duplicate URLs were merged and no title, company, LinkedIn URL, or search result was invented.
8. Confirm every retained row evaluates **Relevancy** as either `Decision Maker` or `Relevant`.
9. Confirm every **Relevant title** is a concise, natural single title (1–2 words, never slashed/combined titles) and every **LinkedIn URL** is either a verified `linkedin.com/in/...` URL or `Not found` (never a company website URL).
