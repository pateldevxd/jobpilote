# Troubleshooting

| Problem | What to do |
|---|---|
| Nothing happens when I press Start | Import dorks first (Queue page). Check Logs for errors. |
| Page opened but "0 results" | Accept or reject the engine's cookie banner once, then press Next. If the engine changed its layout, the overlay says "Generic reader used". Check Results, and report the engine. |
| "CAPTCHA detected" | Solve it yourself in the tab; DorkPilot saves the page afterwards. Then raise "Minimum seconds between searches" or lower the daily limit. Searching too fast causes CAPTCHAs. |
| Google or Brave results have no URL | Expected: these engines no longer put the real address in the page. Use Bing or DuckDuckGo for full URLs. |
| "This search is not the current queue item" | You searched something else in DorkPilot's tab. Press Next to continue the queue. |
| I closed the search tab | The session pauses; press Start, and a new tab opens at the same dork and page. |
| Chrome restarted | The queue, results and progress are saved. Press Start or Next to continue; a page that was already saved is not searched again. |
| Daily search limit reached | Raise it in Settings or continue tomorrow. |
| Page visits show "no_permission" | Click **Allow page visits** on the Page visits page. |
| Many "blocked_robots" | Those sites do not allow automated visits. DorkPilot respects that; there is no override. |
| A site shows "denied" or is paused | The site refused access (401, 403, 429 or 503). Visits to it resume later automatically (429/503) or not at all (401/403). |
| Proxy test: "proxy IP equals your own IP" | Check host and port. Make sure **Enable proxy module** is on and saved. |
| Proxy: "rejected the username or password" | Copy the credentials again from Webshare (HTTP proxy, not SOCKS). |
| Proxy: "Another extension controls Chrome proxy settings" | Disable the other proxy or VPN extension, or use a separate Chrome profile. |
| Excel shows everything in one column | Use **Excel CSV** (semicolon-separated), not CSV. |
| Hotkey Alt+Shift+N does nothing | Another extension may use it. Change it at `chrome://extensions/shortcuts`. |
| Status stays on "Loading…", or "IO error: …/LOCK" / "Internal error opening backing store for indexedDB" | The Chrome profile folder path is too long for Windows (260-character limit). `npm start` uses a short folder, `C:\Users\<you>\.dorkpilot-chrome`. Set `DORKPILOT_PROFILE` to another short folder if needed. When loading DorkPilot into your own Chrome, this does not apply. |
| "The requested version (1) is less than the existing version (2)" | DorkPilot was updated but Chrome still runs the old background code. Open `chrome://extensions`, click the reload arrow on DorkPilot, and reopen its tab. Your data is kept. |
| Errors page: "Setting the document's base URI … violates the following Content Security Policy directive" | Fixed in this version (pages are read without their <base> tag). Click reload on DorkPilot at `chrome://extensions`, then Clear all on the Errors page. |
| Start over | Settings → Delete everything (this also deletes the proxy credentials). |
