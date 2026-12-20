# Decision Makers Finder

## Project Overview

Decision Makers Finder is a Manifest V3 browser extension that collects LinkedIn profile search results for a target website, displays live run progress in a dedicated Log Window (`monitor.html` / `monitor.js`), manages preferences in `settings.html` / `settings.js`, and sends collected rows to a configured AI chat.

## Instructions

- Whenever a complete feature or sub-feature is developed, commit the changes and push them to GitHub.
- When the user asks to update a skill, first check for its global version. If a global version exists, update the global skill first, and then copy/sync all of its contents to the matching skill inside the project's `.agents/skills/` folder (if available) so the project copy matches the global version.
- For requested changes in GoHighLevel or Google Sheets, first verify that an API endpoint or API-backed connector supports the specific change, then use it to make the change and verify the result. Browser permission defaults to false. If the API or connector cannot complete the change because the endpoint is unavailable, access is denied, or the request fails, explain the blocker and ask the user for permission before using the browser. Use the browser only after the user explicitly grants permission for that task.
