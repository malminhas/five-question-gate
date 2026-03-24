# Five Question Gate

A Chrome side-panel extension (MV3, v1.1.0) that assesses climate claims and AI-for-climate proposals found on any webpage — or pasted in manually — using the Five Question Gate framework, powered by the Claude API.

![Five Question Gate extension assessing a climate claim on the Bezos Earth Fund website](screenshot.png)

---

## The Five Question Gate

The Five Question Gate is a structured framework for evaluating climate claims and AI-for-climate proposals:

1. **What happens to emissions?** — Does this application, on balance, reduce more emissions than it creates? What is the honest baseline comparison?
2. **Who gains power, and who loses it?** — Does the community being "served" have more agency afterward, or less? Watch for projects that centralise power while claiming to distribute it.
3. **Can affected people understand what's happening?** — If AI is shaping decisions about someone's land, water, or livelihood, can they see how? Can they challenge it?
4. **What's the worst-case failure?** — When this tool fails, what happens? Size caution to the stakes.
5. **Who's in charge, and who benefits?** — Who decides how the tool works, who can change it, and who holds accountability when things go wrong?

---

## Features

- **Page tab** — extracts visible text from the active browser tab (preferring `<article>` / `<main>` containers, falling back to full body) and sends it to Claude for assessment
- **Selection tab** — runs the gate on text you have highlighted on the page
- **Paste tab** — accepts manually pasted text or claims for assessment
- **History tab** — stores up to 100 previous analyses; each entry shows the RAG (red/amber/green) rating, source domain, and date; individually deletable with JSON export/import backup
- **Inline settings** — API key and Claude model selection managed within the panel via the gear icon; no separate options page required
- Results persist across panel close/reopen and page navigation

### Assessment output format

For each of the five questions, Claude returns:
- **Assessment** — pass, partial, or fail verdict
- **Evidence** — specific elements from the content supporting the assessment
- **Weakness** — the most significant gap or unanswered aspect
- **Suggestion** — one concrete improvement

Followed by a **Gate Summary** table with per-question verdicts (Pass / Partial / Fail with 🟢 / 🟡 / 🔴), an overall Green / Amber / Red rating, and a short overall assessment paragraph.

---

## Installation

1. Clone or download this repository
2. Open Chrome and go to `chrome://extensions`
3. Enable **Developer mode** (top right)
4. Click **Load unpacked** and select the `five-question-gate-extension/` directory
5. Click the extension icon in the toolbar to open the side panel
6. Click the gear icon (⚙) and enter your [Anthropic API key](https://console.anthropic.com/)

An Anthropic API key is required. Your key is stored locally in Chrome and sent only to `api.anthropic.com`.

---

## Configuration

| Setting | Options | Default |
|---|---|---|
| Claude model | `claude-sonnet-4-6`, `claude-opus-4-6`, `claude-haiku-4-5-20251001` | `claude-sonnet-4-6` |

Sonnet is the recommended default — capable and fast. Opus gives the most thorough assessments; Haiku is faster and more economical.

---

## File structure

```
five-question-gate-extension/
├── manifest.json       # MV3 manifest — sidePanel, storage, scripting, activeTab permissions
├── background.js       # Service worker — handles Claude API calls and the system prompt
├── panel.html          # Side panel markup
├── panel.css           # Side panel styles
├── panel.js            # Side panel logic (tabs, history, settings, markdown rendering)
├── content.js          # Content script (fallback)
├── options.html        # Standalone options page
├── options.css
├── options.js
└── icons/
    └── icon.svg
```

### Key implementation notes

- API calls are made from the background service worker (`background.js`) to avoid CORS restrictions in the panel context
- Page text extraction uses `executeScript` with `innerText` to capture only visible rendered text, automatically excluding scripts, styles, and hidden elements
- The full Five Question Gate system prompt lives in `background.js`
- History is stored in `chrome.storage.local` (up to 100 entries); the most recent analysis is restored automatically when the panel reopens
- The built-in markdown renderer in `panel.js` handles headings, tables, lists, bold/italic, and code spans without any external dependencies
