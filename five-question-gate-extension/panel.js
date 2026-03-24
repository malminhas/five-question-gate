// ── State ────────────────────────────────────────────────────────────────────

let activeTab = 'page';
let activeHistoryId = null;  // ID of the history item currently shown in results
let pendingRestore = null;   // Parsed backup data awaiting user confirmation
let settingsOpen = false;    // Whether the inline settings panel is showing

const MAX_HISTORY = 100;

// ── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  const { apiKey, currentAnalysis, analysisHistory = [] } =
    await chrome.storage.local.get(['apiKey', 'currentAnalysis', 'analysisHistory']);

  // Key status
  if (apiKey) {
    show('keyBadge');
    el('analyzeBtn').disabled = false;
    el('analyzeSelBtn').disabled = false;
  } else {
    show('noKeyBanner');
  }

  // Restore the last analysis so the user picks up where they left off
  if (currentAnalysis) {
    renderResults(currentAnalysis.result, currentAnalysis);
  }

  // Load history list
  renderHistoryList(analysisHistory);

  // Show page metadata (title/URL) from the tabs API — no scripting needed here
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab) {
      el('pageTitle').textContent = tab.title || 'Untitled page';
      el('pageUrl').textContent = tab.url || '';
      el('sourceTag').textContent = 'ready';
      show('pageInfo');
    }
  } catch (e) {
    console.error('[5Q] tab query:', e);
  }
}

// ── Settings ──────────────────────────────────────────────────────────────────

async function openSettings() {
  settingsOpen = true;
  el('settingsBtn').innerHTML = '&#10005;';
  el('settingsBtn').title = 'Close settings';

  // Pre-fill with stored values
  const { apiKey, model } = await chrome.storage.local.get(['apiKey', 'model']);
  el('apiKeyInput').value = apiKey || '';
  el('modelSelect').value = model || 'claude-sonnet-4-6';
  hide('savedConfirm');

  // Hide everything except the settings panel
  hide('noKeyBanner');
  hide('tabBar');
  ['page', 'paste', 'history'].forEach(t => hide(`${t}panel`));
  hide('loading');
  hide('errorBox');
  hide('results');
  show('settingsPanel');
}

async function closeSettings() {
  settingsOpen = false;
  el('settingsBtn').innerHTML = '&#9881;';
  el('settingsBtn').title = 'Settings';

  hide('settingsPanel');
  show('tabBar');
  el(`${activeTab}panel`).classList.remove('hidden');

  // Re-evaluate key status after possible save
  const { apiKey } = await chrome.storage.local.get('apiKey');
  if (apiKey) {
    show('keyBadge');
    hide('noKeyBanner');
    el('analyzeBtn').disabled = false;
    el('analyzeSelBtn').disabled = false;
  } else {
    hide('keyBadge');
    show('noKeyBanner');
    el('analyzeBtn').disabled = true;
    el('analyzeSelBtn').disabled = true;
  }

  // Restore results if there were any
  if (el('resultsInner').innerHTML) show('results');
}

// ── Tab switching ─────────────────────────────────────────────────────────────

function switchTab(name) {
  const prev = activeTab;
  activeTab = name;
  ['page', 'paste', 'history'].forEach(t => {
    el(`tab${cap(t)}`).classList.toggle('active', t === name);
    el(`${t}panel`).classList.toggle('hidden', t !== name);
  });
  hide('loading');
  hide('errorBox');

  // Clear results when switching between Page and Paste — the results shown
  // belong to the previous tab's context and would be misleading in the new one.
  // History is exempt: it deliberately shows items in the shared results pane.
  const contentTabs = ['page', 'paste'];
  if (contentTabs.includes(prev) && contentTabs.includes(name) && prev !== name) {
    hide('results');
    hide('resultsLabel');
  }
}

function cap(s) { return s[0].toUpperCase() + s.slice(1); }

// ── Page analysis ─────────────────────────────────────────────────────────────

async function runPageAnalysis(useSelection) {
  const { apiKey, model } = await chrome.storage.local.get(['apiKey', 'model']);
  if (!apiKey) return showError('No API key set. Click ⚙ to open Settings.');

  showLoading();

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error('No active tab found.');

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        // innerText returns only visible rendered text — it auto-excludes
        // scripts, styles, and hidden elements without any DOM surgery.
        // Cloning + removing tags caused regressions on sites that wrap
        // main content inside <header> or other "noise" elements.
        function getText(el) {
          return (el.innerText || '').replace(/\s+/g, ' ').trim();
        }

        // Prefer a semantic content container if one exists and is substantial
        for (const s of ['article', 'main', '[role="main"]']) {
          const found = document.querySelector(s);
          if (found) {
            const text = getText(found);
            if (text.length > 200) {
              const sel = window.getSelection().toString().trim();
              return { selection: sel.length > 50 ? sel : null, pageText: text.substring(0, 30000), title: document.title, url: window.location.href };
            }
          }
        }

        // Fall back to full body text
        const pageText = getText(document.body).substring(0, 30000);
        const sel = window.getSelection().toString().trim();
        return { selection: sel.length > 50 ? sel : null, pageText, title: document.title, url: window.location.href };
      }
    });

    const data = results?.[0]?.result;
    if (!data) throw new Error('Page content could not be read.');

    const text = useSelection ? data.selection : data.pageText;
    if (!text) {
      throw new Error(
        useSelection
          ? 'No text selected — select some text on the page first.'
          : 'No readable text found on this page.'
      );
    }

    // Update page info strip with fresh values
    el('pageTitle').textContent = data.title || 'Untitled page';
    el('pageUrl').textContent = data.url || '';
    el('sourceTag').textContent = useSelection ? 'selection' : `${(data.pageText.length / 1000).toFixed(0)}k chars`;
    show('pageInfo');

    await callGate({
      text,
      title: data.title,
      url: data.url,
      sourceType: useSelection ? 'User-selected text' : 'Full page content'
    }, apiKey, model);

  } catch (e) {
    showError(e.message);
  }
}

// ── Paste analysis ────────────────────────────────────────────────────────────

async function runPasteAnalysis() {
  const text = el('pasteArea').value.trim();
  if (!text) return showError('Paste some text first.');

  const { apiKey, model } = await chrome.storage.local.get(['apiKey', 'model']);
  if (!apiKey) return showError('No API key set. Click ⚙ to open Settings.');

  await callGate({
    text,
    title: 'Pasted text',
    url: '(pasted directly)',
    sourceType: 'User-pasted text'
  }, apiKey, model);
}

// ── Shared API call ───────────────────────────────────────────────────────────

async function callGate(content, apiKey, model) {
  showLoading();
  try {
    const result = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { action: 'analyze', content, apiKey, model: model || 'claude-sonnet-4-6' },
        response => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else if (response?.success) resolve(response.result);
          else reject(new Error(response?.error || 'Unknown error'));
        }
      );
    });

    // Persist and display
    const entry = await saveAnalysis(result, content);
    activeHistoryId = null; // this is a fresh analysis, not a history view
    renderResults(result, entry);

  } catch (err) {
    showError(err.message);
  }
}

// ── Persistence ───────────────────────────────────────────────────────────────

async function saveAnalysis(result, content) {
  const entry = {
    id: Date.now().toString(),
    result,
    title: content.title || 'Untitled',
    url: content.url || '',
    sourceType: content.sourceType || '',
    timestamp: Date.now(),
    rag: extractRag(result)
  };

  const { analysisHistory = [] } = await chrome.storage.local.get('analysisHistory');
  const updated = [entry, ...analysisHistory].slice(0, MAX_HISTORY);

  await chrome.storage.local.set({ currentAnalysis: entry, analysisHistory: updated });

  renderHistoryList(updated);
  return entry;
}

function extractRag(text) {
  const m = text.match(/Overall rating[^\n]*(🟢|🟡|🔴)/);
  return m ? m[1] : '○';
}

// ── History ───────────────────────────────────────────────────────────────────

function renderHistoryList(history) {
  const list = el('historyList');

  el('historyCount').textContent = history.length
    ? `${history.length} ${history.length === 1 ? 'analysis' : 'analyses'}`
    : '';

  if (!history.length) {
    list.innerHTML = '';
    show('historyEmpty');
    return;
  }

  hide('historyEmpty');

  list.innerHTML = history.map(item => {
    const date = new Date(item.timestamp).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short'
    });
    let domain = 'pasted';
    try {
      if (item.url && item.url !== '(pasted directly)') {
        domain = new URL(item.url).hostname.replace(/^www\./, '');
      }
    } catch { /* ignore */ }

    const isActive = item.id === activeHistoryId;

    return `<div class="history-item${isActive ? ' active' : ''}" data-id="${item.id}">
      <div class="hi-top">
        <span class="hi-rag">${item.rag || '○'}</span>
        <span class="hi-title">${esc(item.title)}</span>
        <span class="hi-date">${date}</span>
        <button class="hi-delete" data-delete-id="${item.id}" title="Delete">&times;</button>
      </div>
      <div class="hi-bottom">
        <span class="source-tag hi-type">${esc(shortType(item.sourceType))}</span>
        <span class="hi-url">${esc(domain)}</span>
      </div>
    </div>`;
  }).join('');

  list.onclick = e => {
    const del = e.target.closest('[data-delete-id]');
    if (del) { deleteHistoryItem(del.dataset.deleteId); return; }
    const item = e.target.closest('.history-item');
    if (item) viewHistoryItem(item.dataset.id);
  };
}

function shortType(sourceType) {
  if (!sourceType) return '';
  if (sourceType.includes('selection')) return 'selection';
  if (sourceType.includes('pasted')) return 'pasted';
  return 'page';
}

async function viewHistoryItem(id) {
  const { analysisHistory = [] } = await chrome.storage.local.get('analysisHistory');
  const item = analysisHistory.find(h => h.id === id);
  if (!item) return;

  activeHistoryId = id;

  // Highlight active item
  el('historyList').querySelectorAll('.history-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.id === id);
  });

  renderResults(item.result, item);
}

async function deleteHistoryItem(id) {
  const { analysisHistory = [] } = await chrome.storage.local.get('analysisHistory');
  const updated = analysisHistory.filter(h => h.id !== id);
  await chrome.storage.local.set({ analysisHistory: updated });

  if (id === activeHistoryId) {
    activeHistoryId = null;
    hide('results');
  }

  renderHistoryList(updated);
}

// ── Backup / Restore ──────────────────────────────────────────────────────────

async function backupHistory() {
  const data = await chrome.storage.local.get(['analysisHistory', 'currentAnalysis']);
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    analysisHistory: data.analysisHistory || [],
    currentAnalysis: data.currentAnalysis || null
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `5q-history-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function handleRestoreFile(file) {
  if (!file) return;

  const reader = new FileReader();
  reader.onload = e => {
    try {
      const data = JSON.parse(e.target.result);
      if (!Array.isArray(data.analysisHistory)) {
        throw new Error('Invalid backup file — analysisHistory missing.');
      }
      pendingRestore = { data, filename: file.name };
      const n = data.analysisHistory.length;
      el('restoreMsg').textContent =
        `Replace history with ${n} ${n === 1 ? 'analysis' : 'analyses'} from "${file.name}"?`;
      show('restoreConfirm');
    } catch (err) {
      showError(`Could not read backup: ${err.message}`);
    }
  };
  reader.readAsText(file);

  // Reset so the same file can be re-selected if needed
  el('restoreInput').value = '';
}

async function confirmRestore() {
  if (!pendingRestore) return;
  const { data } = pendingRestore;
  pendingRestore = null;
  hide('restoreConfirm');

  await chrome.storage.local.set({
    analysisHistory: data.analysisHistory,
    currentAnalysis: data.currentAnalysis || null
  });

  renderHistoryList(data.analysisHistory);

  if (data.currentAnalysis) {
    renderResults(data.currentAnalysis.result, data.currentAnalysis);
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
  el('assessPasteBtn').disabled = true;
}

function renderResults(text, entry) {
  hide('loading');
  el('analyzeBtn').disabled = false;
  el('analyzeSelBtn').disabled = false;
  el('assessPasteBtn').disabled = el('pasteArea').value.trim().length === 0;

  // Label showing what's being displayed
  if (entry) {
    const date = new Date(entry.timestamp).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric'
    });
    el('resultsLabel').textContent = `${entry.title} — ${date}`;
    show('resultsLabel');
  } else {
    hide('resultsLabel');
  }

  el('resultsInner').innerHTML = renderMarkdown(text);
  show('results');
  el('results').scrollTop = 0;
}

function showError(msg) {
  hide('loading');
  el('analyzeBtn').disabled = false;
  el('analyzeSelBtn').disabled = false;
  el('assessPasteBtn').disabled = el('pasteArea').value.trim().length === 0;
  el('errorMsg').textContent = msg;
  show('errorBox');
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── Markdown renderer ─────────────────────────────────────────────────────────

function renderMarkdown(text) {
  const lines = text.split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^-{3,}$/.test(trimmed)) { out.push('<hr>'); i++; continue; }

    let m;
    if ((m = line.match(/^#### (.+)/))) { out.push(`<h4>${inline(m[1])}</h4>`); i++; continue; }
    if ((m = line.match(/^### (.+)/)))  { out.push(`<h3>${inline(m[1])}</h3>`); i++; continue; }
    if ((m = line.match(/^## (.+)/)))   { out.push(`<h2>${inline(m[1])}</h2>`); i++; continue; }
    if ((m = line.match(/^# (.+)/)))    { out.push(`<h2>${inline(m[1])}</h2>`); i++; continue; }

    if (/^\|.+\|$/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\|.+\|$/.test(lines[i])) { rows.push(lines[i]); i++; }
      out.push(renderTable(rows));
      continue;
    }

    if (/^[-*] /.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*] /.test(lines[i])) {
        items.push(`<li>${inline(lines[i].slice(2))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    if (/^\d+\. /.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) {
        items.push(`<li>${inline(lines[i].replace(/^\d+\. /, ''))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    if (line.startsWith('> ')) {
      const parts = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        parts.push(inline(lines[i].slice(2)));
        i++;
      }
      out.push(`<blockquote>${parts.join('<br>')}</blockquote>`);
      continue;
    }

    if (trimmed) out.push(`<p>${inline(line)}</p>`);
    i++;
  }

  return out.join('\n');
}

function inline(text) {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}

function renderTable(lines) {
  const parseRow = l => l.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  const headers = parseRow(lines[0]);
  const bodyRows = lines.slice(2);
  const thead = `<thead><tr>${headers.map(h => `<th>${inline(h)}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${bodyRows.map(r =>
    `<tr>${parseRow(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`
  ).join('')}</tbody>`;
  return `<table>${thead}${tbody}</table>`;
}

// ── Event listeners ───────────────────────────────────────────────────────────

el('tabPage').addEventListener('click', () => switchTab('page'));
el('tabPaste').addEventListener('click', () => switchTab('paste'));
el('tabHistory').addEventListener('click', () => switchTab('history'));

el('analyzeBtn').addEventListener('click', () => runPageAnalysis(false));
el('analyzeSelBtn').addEventListener('click', () => runPageAnalysis(true));

el('pasteArea').addEventListener('input', () => {
  const len = el('pasteArea').value.trim().length;
  el('pasteCount').textContent = len.toLocaleString() + ' chars';
  el('assessPasteBtn').disabled = len === 0;
});

el('clearBtn').addEventListener('click', () => {
  el('pasteArea').value = '';
  el('pasteCount').textContent = '0 chars';
  el('assessPasteBtn').disabled = true;
  hide('errorBox');
});

el('assessPasteBtn').addEventListener('click', runPasteAnalysis);

el('backupBtn').addEventListener('click', backupHistory);
el('restoreInput').addEventListener('change', e => handleRestoreFile(e.target.files?.[0]));
el('confirmRestoreBtn').addEventListener('click', confirmRestore);
el('cancelRestoreBtn').addEventListener('click', () => {
  pendingRestore = null;
  hide('restoreConfirm');
});

el('settingsBtn').addEventListener('click', () => settingsOpen ? closeSettings() : openSettings());
el('goToSettings').addEventListener('click', openSettings);

el('toggleKeyVis').addEventListener('click', () => {
  const input = el('apiKeyInput');
  input.type = input.type === 'password' ? 'text' : 'password';
});

el('saveSettingsBtn').addEventListener('click', async () => {
  const apiKey = el('apiKeyInput').value.trim();
  const model = el('modelSelect').value;
  await chrome.storage.local.set({ apiKey, model });
  show('savedConfirm');
  setTimeout(() => hide('savedConfirm'), 2000);
});

init();
