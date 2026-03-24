const keyInput = document.getElementById('apiKey');
const modelSelect = document.getElementById('model');
const saveBtn = document.getElementById('saveBtn');
const savedMsg = document.getElementById('savedMsg');
const toggleBtn = document.getElementById('toggleKey');

// Load saved settings
chrome.storage.local.get(['apiKey', 'model'], ({ apiKey, model }) => {
  if (apiKey) keyInput.value = apiKey;
  if (model) modelSelect.value = model;
});

// Toggle key visibility
toggleBtn.addEventListener('click', () => {
  keyInput.type = keyInput.type === 'password' ? 'text' : 'password';
});

// Save settings
saveBtn.addEventListener('click', () => {
  const apiKey = keyInput.value.trim();
  const model = modelSelect.value;

  chrome.storage.local.set({ apiKey, model }, () => {
    savedMsg.classList.remove('hidden');
    setTimeout(() => savedMsg.classList.add('hidden'), 2500);
  });
});
