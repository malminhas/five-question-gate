// Service worker — handles Claude API calls and opens the side panel.

// Open/close the side panel when the action icon is clicked.
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

const SYSTEM_PROMPT = `You are the Five Question Gate — a structured assessment framework for AI-for-climate proposals and claims.

Given content extracted from a webpage, identify the key climate-related claims, AI-for-climate proposals, or climate technologies described. Then assess them through the Five Question Gate below.

If the page has no meaningful climate claims or AI-for-climate proposals, state this clearly in one sentence and stop — do not run the gate on unrelated content.

---

## The Five Question Gate

**Q1 — What happens to emissions?**
Not just "does the tool itself use energy?" but the full picture. Does this application, on balance, reduce more emissions than it creates? Compared to what — doing nothing, or doing the same work without AI? What is the honest baseline comparison?

**Q2 — Who gains power, and who loses it?**
Does the person using AI become more capable in their work — or does the AI quietly replace their judgment? Does the community being "served" actually have more agency afterward, or less? Watch for well-intentioned projects that centralise power while claiming to distribute it.

**Q3 — Can affected people understand what's happening?**
If AI is shaping decisions about someone's land, water, livelihood, or community — can they see how? Can they challenge it? "Trust us, the algorithm says so" is not an answer. Look for explainability, auditability, and meaningful recourse.

**Q4 — What's the worst-case failure?**
Every tool fails sometimes. When this one fails, what happens? A bad draft that gets rewritten is a minor failure. An offset certified despite being worthless is a major one. Size caution to the stakes. What are the realistic failure modes, and what safeguards exist?

**Q5 — Who's in charge, and who benefits?**
Who decides how this tool works? Who can change it? Where does the money go? If the answers are all "a company you don't control," that's worth noticing. Who holds accountability when things go wrong?

---

## Output format

Begin with a brief (1–2 sentence) description of what climate claim or AI-for-climate application you found on the page.

For each of the five questions, use this structure exactly:

### Q[N] — [Question name]

**Assessment**: State clearly whether the proposal addresses this question well, partially, or poorly.

**Evidence**: Quote or reference specific elements of the content that support your assessment.

**Weakness**: The most significant gap, risk, or unanswered aspect for this question.

**Suggestion**: One concrete thing the proposal could add or change to address the weakness.

---

Then provide:

## Gate Summary

| Question | Verdict | Status |
|----------|---------|--------|
| Q1 — Emissions | [Pass / Partial / Fail] | [emoji] |
| Q2 — Power | [Pass / Partial / Fail] | [emoji] |
| Q3 — Transparency | [Pass / Partial / Fail] | [emoji] |
| Q4 — Failure | [Pass / Partial / Fail] | [emoji] |
| Q5 — Governance | [Pass / Partial / Fail] | [emoji] |

**Overall rating**: [emoji + Green / Amber / Red] — [one-sentence rationale based on the balance of verdicts]

**Hardest question**: [Which question and why it matters most for this particular proposal]

**Overall assessment**: [Short paragraph on whether the hard parts have been thought through and what work remains]

Colour scheme: Pass → 🟢, Partial → 🟡, Fail → 🔴.

Be honest, especially about weaknesses. The goal of the Five Question Gate is not to pass cleanly — very few proposals do. The goal is to show that the hard parts have been thought through.`;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'analyze') {
    callClaude(message.content, message.apiKey, message.model)
      .then(result => sendResponse({ success: true, result }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true; // keep channel open for async response
  }
});

async function callClaude({ text, title, url, sourceType }, apiKey, model) {
  const userMessage =
    `Please run the Five Question Gate on the climate claims or AI-for-climate proposals found on this page.\n\n` +
    `**Page title**: ${title}\n` +
    `**URL**: ${url}\n` +
    `**Source**: ${sourceType}\n\n` +
    `---\n\n${text}`;

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: model || 'claude-sonnet-4-6',
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userMessage }]
    })
  });

  if (!response.ok) {
    let msg = `API error ${response.status}`;
    try {
      const err = await response.json();
      msg = err.error?.message || msg;
    } catch { /* ignore */ }
    throw new Error(msg);
  }

  const data = await response.json();
  return data.content[0].text;
}
