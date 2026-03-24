// Extracts the main text content from the page.
// Prefers any active user selection; falls back to the best main-content element.

function extractPageText() {
  const selectors = [
    'article', 'main', '[role="main"]',
    '.article-body', '.post-content', '.entry-content',
    '.content', '#content', '#main'
  ];

  let el = null;
  for (const sel of selectors) {
    el = document.querySelector(sel);
    if (el) break;
  }
  if (!el) el = document.body;

  const clone = el.cloneNode(true);
  ['script', 'style', 'nav', 'header', 'footer', 'aside', 'noscript', 'iframe'].forEach(tag => {
    clone.querySelectorAll(tag).forEach(n => n.remove());
  });

  return (clone.innerText || clone.textContent || '')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 30000); // ~8k tokens
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'getContent') {
    const selectionText = window.getSelection().toString().trim();
    sendResponse({
      selection: selectionText.length > 50 ? selectionText : null,
      pageText: extractPageText(),
      title: document.title,
      url: window.location.href
    });
  }
  return true;
});
