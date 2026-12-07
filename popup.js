"use strict";
const source = document.getElementById("source");
const result = document.getElementById("result");
const count = document.getElementById("count");
const previewButton = document.getElementById("preview");
const copyButton = document.getElementById("copy");
const insertButton = document.getElementById("insert");
const restoreButton = document.getElementById("restore");
const clearButton = document.getElementById("clear");
const clearSessionButton = document.getElementById("clearSession");
const status = document.getElementById("status");
const autoProtect = document.getElementById("autoProtect");
const mode = document.getElementById("mode");
let lastMappingId = null, hasPreview = false;

function announce(message) {
  status.textContent = message;
  // Also log to console for debugging
  console.log("[Redactor] " + message);
}

async function loadSettings() {
  const values = await chrome.storage.local.get(["autoProtect", "mode"]);
  autoProtect.checked = values.autoProtect !== false;
  mode.value = values.mode === "direct" ? "direct" : "approval";
}
async function saveSettings() {
  await chrome.storage.local.set({ autoProtect: autoProtect.checked, mode: mode.value });
  announce("Settings saved.");
}
autoProtect.addEventListener("change", saveSettings);
mode.addEventListener("change", saveSettings);

previewButton.addEventListener("click", async function () {
  const redacted = Redactor.redactText(source.value);
  result.value = redacted.text;
  count.textContent = redacted.total ? redacted.total + " match(es) · " + Object.keys(redacted.counts).join(", ") : "No supported patterns found";
  hasPreview = true;
  copyButton.disabled = !redacted.total;
  insertButton.disabled = !redacted.total;
  restoreButton.disabled = !redacted.total;
  lastMappingId = redacted.total ? Redactor.makeMappingId() : null;
  if (redacted.total) {
    try {
      const stored = await chrome.runtime.sendMessage({ type: "store-mapping", mappingId: lastMappingId, mapping: redacted.mapping });
      if (!stored || !stored.ok) { announce("Preview ready, but the restore mapping could not be saved."); return; }
    } catch (_) { announce("Preview ready, but session restore is unavailable."); return; }
  }
  announce(redacted.total ? "Preview ready. Original values stayed in this browser session." : "No matching patterns found; check the text manually.");
});

copyButton.addEventListener("click", async function () {
  if (!hasPreview || !result.value) return;
  try { await navigator.clipboard.writeText(result.value); announce("Redacted text copied."); }
  catch (_) { result.focus(); result.select(); announce("Select the result and copy it manually."); }
});

insertButton.addEventListener("click", async function () {
  if (!hasPreview || !result.value) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return announce("No active tab found.");
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "insert-text", text: result.value });
    announce(response && response.ok ? "Redacted text inserted into the chat draft." : "No supported chat composer found. Copy the result instead.");
  } catch (_) { announce("This page is not a supported AI chat. Copy the result instead."); }
});

restoreButton.addEventListener("click", async function () {
  if (!hasPreview || !lastMappingId) return;
  try {
    const response = await chrome.runtime.sendMessage({ type: "restore-text", mappingId: lastMappingId, text: result.value });
    if (response && response.ok && typeof response.text === "string") {
      source.value = response.text;
      result.value = response.text;
      hasPreview = false;
      copyButton.disabled = true;
      insertButton.disabled = true;
      restoreButton.disabled = true;
      lastMappingId = null;
      announce("Original text restored in this popup.");
    } else announce("The session mapping expired or was cleared; the original cannot be restored.");
  } catch (_) { announce("Could not restore this session mapping."); }
});

clearButton.addEventListener("click", function () {
  source.value = ""; result.value = ""; count.textContent = "Nothing scanned yet";
  copyButton.disabled = true; insertButton.disabled = true; restoreButton.disabled = true;
  hasPreview = false; lastMappingId = null; announce("Cleared.");
});

clearSessionButton.addEventListener("click", async function () {
  try {
    const response = await chrome.runtime.sendMessage({ type: "clear-mappings" });
    announce(response && response.ok ? "Session restore mappings cleared." : "Could not clear session mappings.");
    lastMappingId = null; restoreButton.disabled = true;
  } catch (_) { announce("Could not clear session mappings."); }
});

// Keyboard shortcuts
document.addEventListener("keydown", (e) => {
  // Ctrl+Enter to preview
  if (e.ctrlKey && e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    previewButton.click();
  }
  // Ctrl+Shift+C to copy
  if (e.ctrlKey && e.shiftKey && e.key === "C") {
    e.preventDefault();
    if (!copyButton.disabled) copyButton.click();
  }
  // Ctrl+Shift+V to insert
  if (e.ctrlKey && e.shiftKey && e.key === "V") {
    e.preventDefault();
    if (!insertButton.disabled) insertButton.click();
  }
  // Escape to clear
  if (e.key === "Escape") {
    clearButton.click();
  }
});

loadSettings().catch(() => announce("Could not load settings."));