"use strict";
const source = document.getElementById("source");
const result = document.getElementById("result");
const count = document.getElementById("count");
const charCount = document.getElementById("charCount");
const previewButton = document.getElementById("preview");
const copyButton = document.getElementById("copy");
const insertButton = document.getElementById("insert");
const restoreButton = document.getElementById("restore");
const status = document.getElementById("status");
const autoProtect = document.getElementById("autoProtect");
const mode = document.getElementById("mode");
let lastMappingId = null, hasPreview = false, mappingStored = false;

function announce(message) { status.textContent = message; }
function setResultState(kind, label) {
  count.textContent = label;
  count.className = "result-pill" + (kind ? " " + kind : "");
}
function invalidatePreview() {
  hasPreview = false;
  mappingStored = false;
  lastMappingId = null;
  result.value = "";
  setResultState("", "Not scanned");
  copyButton.disabled = true;
  insertButton.disabled = true;
  restoreButton.disabled = true;
  previewButton.disabled = !source.value.trim();
}
function updateCharacterCount() {
  const length = source.value.length;
  charCount.textContent = length.toLocaleString() + (length === 1 ? " character" : " characters");
  previewButton.disabled = !source.value.trim();
}
source.addEventListener("input", function () {
  updateCharacterCount();
  if (hasPreview) {
    invalidatePreview();
    announce("Text changed. Scan again to update the preview.");
  }
});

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
  const input = source.value;
  if (!input.trim()) return;
  previewButton.disabled = true;
  previewButton.textContent = "Scanning…";
  try {
    const redacted = Redactor.redactText(input);
    result.value = redacted.text;
    hasPreview = true;
    copyButton.disabled = !redacted.text;
    insertButton.disabled = !redacted.text;
    restoreButton.disabled = !redacted.total;
    lastMappingId = redacted.total ? Redactor.makeMappingId() : null;
    mappingStored = false;
    if (redacted.total) {
      try {
        const stored = await chrome.runtime.sendMessage({ type: "store-mapping", mappingId: lastMappingId, mapping: redacted.mapping });
        mappingStored = !!(stored && stored.ok);
      } catch (_) {}
    }
    if (redacted.total) {
      setResultState("has-matches", redacted.total + (redacted.total === 1 ? " match" : " matches"));
      restoreButton.disabled = !mappingStored;
      announce(mappingStored ? "Preview ready. You can copy, insert, or restore the original." : "Preview ready. Restore history is unavailable for this scan.");
    } else {
      setResultState("clean", "No matches found");
      announce("No supported patterns found. You can still copy or insert the unchanged text.");
    }
  } catch (_) {
    hasPreview = false;
    setResultState("", "Scan failed");
    announce("Could not scan this text. Try a smaller selection.");
  } finally {
    previewButton.textContent = "✦  Scan and redact";
    previewButton.disabled = !source.value.trim();
  }
});

copyButton.addEventListener("click", async function () {
  if (!hasPreview || !result.value) return;
  try { await navigator.clipboard.writeText(result.value); announce("Preview copied to clipboard."); }
  catch (_) { result.focus(); result.select(); announce("Select the preview and copy it manually."); }
});
insertButton.addEventListener("click", async function () {
  if (!hasPreview || !result.value) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return announce("No active tab found.");
  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "insert-text", text: result.value });
    announce(response && response.ok ? "Text inserted into the chat draft. Review it before sending." : "No supported chat composer found. Copy the result instead.");
  } catch (_) { announce("This page is not a supported AI chat. Copy the result instead."); }
});
restoreButton.addEventListener("click", async function () {
  if (!hasPreview || !lastMappingId || !mappingStored) return;
  try {
    const response = await chrome.runtime.sendMessage({ type: "restore-text", mappingId: lastMappingId, text: result.value });
    if (response && response.ok && typeof response.text === "string") {
      source.value = response.text;
      result.value = response.text;
      updateCharacterCount();
      hasPreview = false;
      mappingStored = false;
      copyButton.disabled = true;
      insertButton.disabled = true;
      restoreButton.disabled = true;
      lastMappingId = null;
      setResultState("clean", "Original restored");
      announce("Original text restored in the input area.");
    } else {
      restoreButton.disabled = true;
      mappingStored = false;
      announce("The restore mapping expired or was cleared.");
    }
  } catch (_) { announce("Could not restore this session mapping."); }
});
document.getElementById("clear").addEventListener("click", function () {
  source.value = "";
  result.value = "";
  updateCharacterCount();
  invalidatePreview();
  announce("Workspace cleared.");
});
document.getElementById("clearSession").addEventListener("click", async function () {
  try {
    const response = await chrome.runtime.sendMessage({ type: "clear-mappings" });
    announce(response && response.ok ? "Restore history cleared from this browser session." : "Could not clear restore history.");
    lastMappingId = null;
    mappingStored = false;
    restoreButton.disabled = true;
  } catch (_) { announce("Could not clear restore history."); }
});
updateCharacterCount();
loadSettings().catch(() => announce("Could not load settings."));
