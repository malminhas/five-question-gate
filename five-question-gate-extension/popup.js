// ── State ────────────────────────────────────────────────────────────────────

let pageData = null; // { selection, pageText, title, url }

// ── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  const { apiKey } = await chrome.storage.local.get('apiKey');

  if (!apiKey) {
    show('noKeyBanner');
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Inject content script (safe to call if already injected)
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    }).catch(() => {});

    const data = await tabMessage(tab.id, { action: 'getContent' });

    if (data) {
      pageData = data;

      el('pageTitle').textContent = data.title || 'Untitled page';
      el('pageUrl').textContent = data.url || '';

      if (data.selection) {
        el('sourceTag').textContent = 'Selection detected';
        el('sourceTag').className = 'source-tag source-tag-selection';
        el('analyzeSelBtn').classList.remove('hidden');
        el('analyzeBtn').textContent = 'Analyse full page';
      } else {
        el('sourceTag').textContent =
          `${(data.pageText.length / 1000).toFixed(0)}k chars`;
      }

      show('pageInfo');
    }

    if (apiKey && data) {
      el('analyzeBtn').disabled = false;
    }
  } catch (e) {
    console.error('[5Q] init error:', e);
  }
}

// ── Analysis ─────────────────────────────────────────────────────────────────

async function runAnalysis(useSelection) {
  if (!pageData) {
    return showError('Could not read page content. Try refreshing the page first.');
  }

  const { apiKey, model } = await chrome.storage.local.get(['apiKey', 'model']);

  if (!apiKey) {
    return showError('No API key set. Click ⚙ to add your Anthropic API key.');
  }

  const text = useSelection ? pageData.selection : pageData.pageText;
  if (!text) {
    return showError('No content to analyse.');
  }

  showLoading();

  try {
    const result = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          action: 'analyze',
          content: {
            text,
            title: pageData.title,
            url: pageData.url,
            sourceType: useSelection ? 'User-selected text' : 'Full page content'
          },
          apiKey,
          model: model || 'claude-sonnet-4-6'
        },
        response => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else if (response?.success) {
            resolve(response.result);
          } else {
            reject(new Error(response?.error || 'Unknown error from background'));
          }
        }
      );
    });

    showResults(result);
  } catch (err) {
    showError(err.message);
  }
}

// ── UI helpers ────────────────────────────────────────────────────────────────

function el(id) { return document.getElementById(id); }
function show(id) { el(id).classList.remove('hidden'); }
function hide(id) { el(id).classList.add('hidden'); }

function showLoading() {
  show('loading');
  hide('results');
  hide('errorBox');
  el('analyzeBtn').disabled = true;
  el('analyzeSelBtn').disabled = true;
}

function showResults(text) {
  hide('loading');
  el('analyzeBtn').disabled = false;
  el('analyzeSelBtn').disabled = false;
  el('resultsInner').innerHTML = renderMarkdown(text);
  show('results');
}

function showError(msg) {
  hide('loading');
  el('analyzeBtn').disabled = false;
  el('analyzeSelBtn').disabled = false;
  el('errorMsg').textContent = msg;
  show('errorBox');
}

function tabMessage(tabId, message) {
  return new Promise(resolve => {
    chrome.tabs.sendMessage(tabId, message, response => {
      resolve(chrome.runtime.lastError ? null : response);
    });
  });
}

// ── Markdown renderer ─────────────────────────────────────────────────────────
//
// Handles the subset of markdown that Claude produces for the Five Question Gate:
// ATX headers (##, ###, ####), bold/italic, tables, unordered + ordered lists,
// blockquotes, horizontal rules, and inline code.

function renderMarkdown(text) {
  const lines = text.split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Horizontal rule
    if (/^-{3,}$/.test(trimmed)) {
      out.push('<hr>');
      i++;
      continue;
    }

    // ATX headers
    let m;
    if ((m = line.match(/^#### (.+)/))) { out.push(`<h4>${inline(m[1])}</h4>`); i++; continue; }
    if ((m = line.match(/^### (.+)/)))  { out.push(`<h3>${inline(m[1])}</h3>`); i++; continue; }
    if ((m = line.match(/^## (.+)/)))   { out.push(`<h2>${inline(m[1])}</h2>`); i++; continue; }
    if ((m = line.match(/^# (.+)/)))    { out.push(`<h2>${inline(m[1])}</h2>`); i++; continue; }

    // Table: line starts and ends with |
    if (/^\|.+\|$/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\|.+\|$/.test(lines[i])) {
        rows.push(lines[i]);
        i++;
      }
      out.push(renderTable(rows));
      continue;
    }

    // Unordered list
    if (/^[-*] /.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*] /.test(lines[i])) {
        items.push(`<li>${inline(lines[i].slice(2))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\. /.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) {
        items.push(`<li>${inline(lines[i].replace(/^\d+\. /, ''))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Blockquote
    if (line.startsWith('> ')) {
      const parts = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        parts.push(inline(lines[i].slice(2)));
        i++;
      }
      out.push(`<blockquote>${parts.join('<br>')}</blockquote>`);
      continue;
    }

    // Non-empty line → paragraph
    if (trimmed) {
      out.push(`<p>${inline(line)}</p>`);
    }

    i++;
  }

  return out.join('\n');
}

// Inline markdown: HTML-escape first, then apply span-level formatting.
// Escaping first is safe because ** / * / ` don't contain HTML special chars.
function inline(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}

function renderTable(lines) {
  const parseRow = l =>
    l.replace(/^\||\|$/g, '').split('|').map(c => c.trim());

  const headers = parseRow(lines[0]);
  // lines[1] is the separator row (|---|---|...) — skip it
  const bodyRows = lines.slice(2);

  const thead =
    `<thead><tr>${headers.map(h => `<th>${inline(h)}</th>`).join('')}</tr></thead>`;
  const tbody =
    `<tbody>${bodyRows
      .map(r => `<tr>${parseRow(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`)
      .join('')}</tbody>`;

  return `<table>${thead}${tbody}</table>`;
}

// ── Event listeners ───────────────────────────────────────────────────────────

el('settingsBtn').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

el('goToSettings').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

el('analyzeBtn').addEventListener('click', () => runAnalysis(false));
el('analyzeSelBtn').addEventListener('click', () => runAnalysis(true));

init();
