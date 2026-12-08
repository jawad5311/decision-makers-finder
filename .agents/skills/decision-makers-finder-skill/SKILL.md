---
name: decision-makers-finder-skill
description: Evaluate supplied LinkedIn profile records first, verify remaining uncertain profiles via Google search using their LinkedIn URL and extracted name, dynamically explore the company website and sitemap when fewer than three confirmed matches exist, omit unrelated contacts, and rank confirmed matches by role priority.
---

# Decision Makers Finder

Evaluate supplied LinkedIn profile records against a target company strictly in this order:

1. **Provided data first:** Classify every supplied profile before doing any external lookups. Confirm target-company matches whose current titles match the 8-tier designation list below, and reject/omit profiles explicitly linked to other companies. As soon as **3 to 4** matching people from the priority designation list are confirmed, **stop immediately**—do not run Google searches or inspect the company website.
2. **Google search for remaining uncertain supplied profiles:** Only if fewer than 3 confirmed priority-designation matches exist after step 1, verify the remaining unknown/unconfirmed supplied profiles individually using a quick Google search HTTP request (or web search) with the **LinkedIn profile URL** and the **person name** (plus company name when helpful). Shortlist matching profiles with qualifying designations and skip non-matches. As soon as **3 to 4** priority-designation matches are shortlisted, **stop immediately**.
3. **Company website exploration (dynamic, no hardcoded paths):** Only if fewer than 3 confirmed priority-designation matches exist after steps 1 and 2, go to the target company's official website, inspect all available links on the website (and its sitemap when available), evaluate which URLs are likely to contain team, leadership, or staff information, and fetch/inspect those pages—including pagination, linked staff bio pages, and HTML/DOM anchor links—to extract each person's **name**, **designation**, and **LinkedIn URL**.

Do not use a LinkedIn connector. The confirmed output may contain only contacts whose titles match the 8-tier designation list. After the confirmed list, show other people connected to the company or unresolved contacts only in a clearly labeled **Unconfirmed profiles** section using the same table format as confirmed matches. Reject contacts confirmed unrelated and omit them from the final output. Keep confirmed matches ordered by the role priority below.

## Inputs

Accept a target company name and one or more candidate records. Each record may contain:

- LinkedIn profile URL
- Google search heading (`heading` / `h3`, e.g., `Chris Marais - Head of Marketing & Communications`)
- title or headline (`title` / `div.YrbPuc`)
- Google search description (`description` / `div.VwiC3b`)
- person name, when available
- official company website

Parse plain text, tables, CSV-like rows, and JSON. Do not silently discard a supplied contact because role or company evidence is missing. Preserve each usable LinkedIn URL, normalizing only surrounding punctuation or a missing `https://`. Deduplicate identical LinkedIn URLs and merge their supplied evidence before evaluating them.

## Step 1: Initial company-status decision (provided data first)

Always evaluate all supplied profiles before performing any Google search or website lookup:

### Confirmed target-company link

Mark a profile **Confirmed** for company-link purposes when its supplied heading, title, or description clearly connects the person to the target company, such as an explicit current employer, exact company or brand name, company website, or unmistakable company-specific wording. This confirms the company connection, not necessarily a qualifying designation.

- Keep the profile.
- Do not run Google verification on it if both company link and qualifying designation are already confirmed.
- Use the supplied evidence in the final link analysis.

### Confirmed other-company profile

Mark a profile **Rejected - other company** when the supplied heading, title, or description explicitly connects the person to a different company.

- Reject the profile.
- Do not run Google verification on it unless the user separately asks to recheck rejected profiles.
- Omit it from the final output (do not display excluded profiles).

### Unknown or unconfirmed supplied profile

Mark a profile **Unknown** when the company connection or qualifying designation cannot be established from the supplied data. This includes missing or incomplete title/description fields, a generic title, an ambiguous company reference, or a snippet that does not identify the employer.

- **Early stop check:** Count confirmed target-company profiles that match the 8-tier priority designation list. If **3 to 4** priority matches are already confirmed from the supplied data, **stop here** and skip Steps 2 and 3.
- Otherwise, proceed to Step 2 for the remaining Unknown/unconfirmed supplied profiles (one at a time, never as an unstructured batch).

## Step 2: Google search verification (remaining supplied profiles)

Do **not** use a LinkedIn connector. Before visiting the company website, verify each remaining Unknown or unconfirmed supplied profile individually via a quick Google search HTTP request (or web search) using:

- the supplied **LinkedIn profile URL** and the **person name** (extracted from supplied text or parsed from the LinkedIn URL slug per **Name and evidence handling**), plus `<target company name>` and `LinkedIn` when helpful.

For each Google search result, compare:

- supplied LinkedIn URL with the returned LinkedIn profile URL
- person name with the returned name
- target company with the returned company
- returned designation/title against the 8-tier priority designation list

Assign one outcome:

- **Verified by Google search (shortlist):** The search result connects the matching LinkedIn profile to the target company **and** confirms a current designation matching the 8-tier priority list. Shortlist the contact in **Confirmed ranked matches**.
- **Skip / Rejected - mismatch:** The search result points to another company, does not connect the person to the target company, or does not match a qualifying designation. Skip the profile (omit confirmed unrelated profiles from the output).
- **Unconfirmed / Unknown - cannot verify:** No clear target-company confirmation or mismatch is returned. Keep for **Unconfirmed profiles** if fewer than 3 confirmed matches are reached.

- **Early stop check:** As soon as **3 to 4** priority-designation matches are confirmed (combining Step 1 and Step 2), **stop here** and skip Step 3 (company website exploration) and all remaining lookups.

Do not claim that a search result proves more than the returned data supports. Record the source evidence in the link analysis.

## Step 3: Official company website research (only when fewer than 3 confirmed matches exist)

Run this step **only** when fewer than 3 confirmed priority-designation matches exist after Steps 1 and 2. Do **not** rely on hardcoded URL paths:

1. **Explore the website dynamically to locate team/people pages:**
   - Start at the official company website URL (homepage) and inspect **all links available on the website** (header navigation, menus, footer links, and internal page links).
   - Also inspect the site's sitemap (e.g., XML sitemap referenced from the site or `robots.txt`, including sub-sitemaps) when available.
   - Evaluate the discovered links and identify every URL likely to list team members, leadership, staff, founders, departments, authors, or company contacts.
   - If the website blocks direct fetching or hides navigation behind client-side scripts, use a Google `site:<domain>` search to discover those team/about/leadership page URLs.
2. **Fetch candidate pages and extract LinkedIn URLs from HTML/DOM:**
   - Fetch or open every candidate page you identified—including pagination and linked individual staff bio pages—rather than relying only on plain text or search-engine summaries.
   - For each person card or profile block, inspect all anchor/icon links (`<a href="...linkedin.com/in/...">`, social icons next to the person's name, or links inside their individual bio page) so you capture all three fields:
     - **Person name**
     - **Designation / title**
     - **LinkedIn profile URL** (whenever linked on the card or bio page), along with the website page URL and company-link wording.
3. **Prioritize the designation list first:**
   - First note people whose designations match the 8-tier primary designation list.
   - As soon as **3 to 4** contacts matching the primary designation list are confirmed (combining supplied matches, Google-verified matches, and website matches), **stop** website/further verification and skip all non-matching contacts.
   - If fewer than 3 confirmed priority-designation matches are found after checking all relevant pages, also collect other people involved with the business from the website (roles outside the priority list or unconfirmed matches) to show in the separate **Unconfirmed profiles** section.

- A website LinkedIn URL matching a supplied URL confirms the company link.
- For **every** relevant team member discovered on the official company website whose LinkedIn URL is not linked on the page (including priority Tier 1–8 roles and key operational/podcast roles such as `Producer`, `Show Manager`, or `Host` when fewer than 3 Tier 1–8 matches exist), run a **real Google search** using `"<person name>" <title> linkedin` (and `"<person name>" "<company name>" linkedin` as fallback) — using `orchestrator/run-search.mjs --domain <domain> --raw-queries --query '"<person name>" <title> linkedin'` in real Chrome whenever available rather than relying solely on summary web search (which often omits LinkedIn `/in/` URLs).
- Evaluate the returned Google LinkedIn results against the target company/podcast:
  - If a matching LinkedIn profile (`linkedin.com/in/...`) is confirmed for the target company, **shortlist** the person in **Confirmed ranked matches** (Tier 1–8 for priority designations; or ranked after Tier 1–8 with Tier `—` as a confirmed secondary/relevant contact when fewer than 3 Tier 1–8 matches exist, with `Relevancy` set to `Decision Maker` or `Relevant` as appropriate and `Verification` set to `Verified by Google search`). Note: when syncing to Google Sheets, only `Decision Maker` contacts are uploaded automatically; `Relevant` contacts are shown in the output table on-screen only.
  - If no matching LinkedIn profile is confirmed after searching Google, include the person in **Unconfirmed profiles** with `LinkedIn URL` set to `Not found` (never put a company website URL in the `LinkedIn URL` column — put the website bio/about page URL in **Link analysis** only).
- Do not treat generic mentions, event attendance, clients, candidates, authorship, or search-result appearance as employment evidence.
- A website contact with a company connection but no confirmed LinkedIn match belongs in **Unconfirmed profiles** with `LinkedIn URL = Not found`, not rejected.

## Role priority and sorting

After filtering and verification, select up to 3 or 4 confirmed contacts whose current titles match the following primary tiers. As soon as 3 to 4 primary contacts are confirmed, stop further lookups and skip non-matching contacts. Preserve input order within the same tier. Google-verified and website-confirmed profiles join the primary shortlist when their role is confirmed.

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

Only the primary designation list may appear in the confirmed ranked table. Do not promote a generic Vice President, Chief Customer Officer, COO, Associate Vice President, or other related role into the confirmed table unless it also matches a listed designation. For **podcast channels**, a **Podcast Host** who is also evidenced as the **Founder, Co-Founder, Owner, Creator, or Executive Producer** of an independent/creator-led podcast qualifies as Tier 7 (Founder / Co-Founder / Owner); a company-employed or media-network **Podcast Host / Host / Presenter** with no ownership or marketing-leadership title belongs in **Unconfirmed profiles** (when fewer than 3 confirmed priority matches exist). When fewer than 3 confirmed priority matches exist, place those company-linked people after the confirmed table under **Unconfirmed profiles**, even when the company connection is confirmed, and state the person's role, LinkedIn URL (if found), evidence, and the reason the contact is not a confirmed designation match.

## Name and evidence handling

Determine each person's name using this priority order:

1. **Primary source:** Use the person's name when it is explicitly supplied or visible in the search heading (`h3`), title, description, company website, or Google search result.
2. **LinkedIn URL slug fallback:** Whenever no explicit name is available from the supplied data, website, or search result, inspect the LinkedIn profile URL slug (since LinkedIn slugs typically contain the person's first and last name—for example, `linkedin.com/in/jane-smith-123456/` → `Jane Smith`, stripping trailing numeric/alphanumeric profile IDs and separating hyphens or concatenated names into a readable name) and use that extracted name for Google search queries and output.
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

For **Verification**, use `Confirmed from supplied data`, `Verified by Google search`, or `Confirmed from company website`.

For **Link analysis**, briefly state the exact supplied wording, Google search evidence, or company website evidence that connects the person to the target company. For Google-verified records, note that the supplied record was Unknown/unconfirmed and summarize the matching company/title/URL evidence returned by Google search.

After the confirmed table, include **Unconfirmed profiles** when applicable (covering company-linked contacts outside the priority designation list, website-discovered contacts without a confirmed LinkedIn match, and unresolved contacts when fewer than 3 confirmed matches exist). Format **Unconfirmed profiles** using the **exact same table columns** as **Confirmed ranked matches**:

| Rank | Tier | Person | LinkedIn URL | Relevant title | Relevancy | Verification | Link analysis |
|---:|---:|---|---|---|---|---|---|

For unconfirmed rows:
- Use `—` for **Rank** and **Tier** when unranked or outside the priority list.
- Include the **Person** name (from supplied data, website, search, or parsed from the LinkedIn URL slug), or `Name unavailable` only if unparseable.
- Include the **LinkedIn URL** ONLY when a verified `linkedin.com/in/...` profile URL is available; otherwise write `Not found` (never place a company website URL in the **LinkedIn URL** column — record website page URLs in **Link analysis** only).
- Include the **Relevant title** when available, or `Title unavailable`.
- Include **Relevancy** (`Decision Maker` or `Relevant`).
- Use `Unconfirmed` (or `Unknown - cannot verify`) for **Verification**.
- In **Link analysis**, state the supplied, Google search, or website evidence and the remaining limitation (or explain why the contact is outside the priority list). Never present unconfirmed profiles as confirmed matches.

## Sample completed output

Target company: Example Media Ltd

**Confirmed ranked matches**

| Rank | Tier | Person | LinkedIn URL | Relevant title | Relevancy | Verification | Link analysis |
|---:|---:|---|---|---|---|---|---|
| 1 | 1 | Jane Smith | https://www.linkedin.com/in/jane-smith/ | CMO | Decision Maker | Confirmed from supplied data | The supplied description says 'CMO at Example Media Ltd,' directly linking Jane Smith to the target company. |
| 2 | 4 | Omar Khan | https://www.linkedin.com/in/omar-khan/ | Head of Marketing | Decision Maker | Verified by Google search | The supplied record was Unknown because the description was incomplete. A Google search using the LinkedIn URL and name 'Omar Khan' returned his matching profile as Head of Marketing at Example Media Ltd. |
| 3 | 6 | Maya Lin | https://www.linkedin.com/in/maya-lin/ | Marketing Manager | Relevant | Confirmed from company website | Listed under the Head of Marketing on examplemedia.com's team page; relevant marketing contact without final executive decision authority. |

**Unconfirmed profiles**

| Rank | Tier | Person | LinkedIn URL | Relevant title | Relevancy | Verification | Link analysis |
|---:|---:|---|---|---|---|---|---|
| — | — | David Patel | https://www.linkedin.com/in/david-patel/ | Chief Operating Officer | Decision Maker | Unconfirmed | Listed on the official company website as COO at Example Media Ltd with linked LinkedIn URL; outside the eight-tier priority designation list. |
| — | — | Alex Reed | https://www.linkedin.com/in/alex-reed/ | Title unavailable | Relevant | Unknown - cannot verify | Name extracted from the LinkedIn URL slug; supplied title and description were empty and no target-company match was found via Google search. |

## Quality checks

1. Confirm provided data was evaluated first: confirmed matches were shortlisted, explicit other-company profiles were rejected and omitted, and all extra steps were skipped if 3 to 4 priority-designation matches were already confirmed.
2. Confirm that before visiting the company website, remaining Unknown/unconfirmed supplied profiles were checked individually via Google search using their LinkedIn profile URL and person name (falling back to the LinkedIn URL slug when no explicit name was present), stopping as soon as 3 to 4 priority matches were confirmed.
3. If fewer than 3 confirmed priority matches existed after Steps 1 and 2, confirm the official company website and its available links/sitemap were dynamically explored (without relying on hardcoded paths) to locate team/leadership/staff pages and inspect their live HTML/DOM—including pagination, linked bio pages, and LinkedIn anchor links next to each person—to extract person name, designation, and LinkedIn URL.
4. Confirm no LinkedIn connector was used and no Excluded profiles section appears in the output.
5. Confirm every recommended supplied URL came from the input, and label website-discovered URLs as discovered rather than supplied.
6. Confirm supplied-data, Google-verified, and website-confirmed matches are sorted strictly by Tier 1 through Tier 8, preserving input order within ties, and unconfirmed contacts appear afterward in the same table format.
7. Confirm every link analysis states the evidence used and avoids speculation.
8. Confirm duplicate URLs were merged and no title, company, LinkedIn URL, or search result was invented.
9. Confirm every retained row evaluates **Relevancy** as either `Decision Maker` or `Relevant`.
10. Confirm every **Relevant title** is a concise, natural single title (1–2 words, never slashed/combined titles) and every **LinkedIn URL** is either a verified `linkedin.com/in/...` URL or `Not found` (never a company website URL).
