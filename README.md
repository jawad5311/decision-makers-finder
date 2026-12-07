# Decision Makers Finder

This Manifest V3 extension adds a floating **Find the Decision Makers** button to websites (and in the extension toolbar popup). Each new run opens a dedicated **Log Window** showing live progress, timestamped activity logs, and the collected rows (`profile url`, `title`, `description`) saved in real time.

## How it works

1. Open any website and click **Find the Decision Makers** (on the page or in the extension popup).
2. The extension opens a Google search tab right next to your starting tab and moves focus to it, then opens a new **Log Window** for that run.
3. All search queries run sequentially inside that **one same Google search tab/window**:
   - After the first query finishes collecting LinkedIn profile links (`profile url`, `title`, `description`), the extension saves the rows, waits **1–2 seconds**, and types the next query directly into the **Google search bar** in that same tab (falling back to updating the tab URL only if needed).
   - If Google requests verification, that tab stays open so you can click **Show Search Tab** in the Log Window, complete verification, and continue automatically.
4. Once all queries finish, the search tab closes:
   - If **Open LinkedIn Profiles** is enabled, collected profiles open in background tabs every 15–30 seconds (up to 3 open profile tabs at a time).
   - If **Open LinkedIn Profiles** is disabled, the run completes directly with all rows saved in the Log Window.
5. Click **Settings…** (from the popup or Log Window) to open the **Settings Window**, where you can configure:
   - Automation toggles (**Extension**, **LinkedIn**, **Open LinkedIn Profiles**)
   - **Search Queries** and **Excluded Domains**
   - **AI Chat URL** (also supports [`ai-url.txt`](ai-url.txt) as a fallback)
   - **Skill Name** to invoke in the AI chat
6. Click **Analyze Data** in the Log Window to open your configured **AI Chat URL**, automatically type the **Skill Name** exactly as written in Settings (if set), paste the collected data, and press **Enter**.
