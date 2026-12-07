"use strict";
const MENU_ID = "redactor-selection";
const MAX_MAPPING_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_MAPPINGS = 20;
const MAPPING_TTL_MS = 60 * 60 * 1000;
const ALLOWED_URLS = [
  "https://chatgpt.com/*", "https://chat.openai.com/*", "https://gemini.google.com/*",
  "https://claude.ai/*", "https://copilot.microsoft.com/*", "https://www.perplexity.ai/*", "https://perplexity.ai/*"
];

chrome.runtime.onInstalled.addListener(async function () {
  chrome.contextMenus.removeAll(function () {
    chrome.contextMenus.create({ id: MENU_ID, title: "Redact selected text with Redactor", contexts: ["selection"], documentUrlPatterns: ALLOWED_URLS });
  });
  const current = await chrome.storage.local.get(["autoProtect", "mode"]);
  await chrome.storage.local.set({ autoProtect: current.autoProtect !== false, mode: current.mode === "direct" ? "direct" : "approval" });
  // Do not set TRUSTED_CONTEXTS - keep session storage isolated
});

chrome.contextMenus.onClicked.addListener(function (info, tab) {
  if (info.menuItemId !== MENU_ID || !tab || !tab.id) return;
  chrome.tabs.sendMessage(tab.id, { type: "redact-selection" }).catch(function () {});
});

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message || sender.id !== chrome.runtime.id || typeof message.type !== "string") return false;
  if (message.type === "store-mapping") {
    storeMapping(message.mappingId, message.mapping)
      .then(() => sendResponse({ ok: true }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === "restore-text") {
    restoreWithMapping(message.mappingId, message.text)
      .then(text => sendResponse({ ok: typeof text === "string", text }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === "clear-mappings") {
    chrome.storage.session.remove(["redactorMappings", "redactorMappingIds", "redactorLastMappingId"])
      .then(async function () {
        try {
          const tabs = await chrome.tabs.query({ url: ALLOWED_URLS });
          await Promise.all(tabs.map(tab => chrome.tabs.sendMessage(tab.id, { type: "clear-local-state" }).catch(() => {})));
        } catch (_) {}
        sendResponse({ ok: true });
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === "redactor-settings") {
    chrome.storage.local.get(["autoProtect", "mode"]).then(settings => {
      sendResponse({ autoProtect: settings.autoProtect !== false, mode: settings.mode === "direct" ? "direct" : "approval" });
    }).catch(() => sendResponse({ autoProtect: true, mode: "approval" }));
    return true;
  }
  return false;
});

let mappingWriteQueue = Promise.resolve();
function storeMapping(mappingId, mapping) {
  const operation = mappingWriteQueue.then(() => storeMappingInternal(mappingId, mapping));
  mappingWriteQueue = operation.catch(err => { console.error("Mapping write error:", err); });
  return operation;
}

async function storeMappingInternal(mappingId, mapping) {
  if (!/^[a-f0-9]{24}$/.test(String(mappingId || ""))) throw new Error("Invalid mapping ID");
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) throw new Error("Invalid mapping");
  const entries = Object.entries(mapping);
  if (entries.length > 100) throw new Error("Too many mapping entries");
  const safeMapping = {};
  for (const [key, value] of entries) {
    if (!/^\[[A-Z_]+_[0-9]+\]$/.test(key) || typeof value !== "string" || value.length > 20000) throw new Error("Invalid mapping entry");
    safeMapping[key] = value;
  }
  const record = { mapping: safeMapping, savedAt: Date.now() };
  if (new TextEncoder().encode(JSON.stringify(record)).length > MAX_MAPPING_BYTES) throw new Error("Mapping is too large");

  const data = await chrome.storage.session.get(["redactorMappings", "redactorMappingIds"]);
  const mappings = data.redactorMappings || {};
  const now = Date.now();
  // Clean expired entries on every write
  let ids = (data.redactorMappingIds || []).filter(id => {
    const item = mappings[id], savedAt = item && item.savedAt;
    return !!item && Number.isFinite(savedAt) && now - savedAt >= 0 && now - savedAt <= MAPPING_TTL_MS;
  });
  mappings[mappingId] = record;
  ids = [mappingId].concat(ids.filter(id => id !== mappingId));
  while (ids.length > MAX_MAPPINGS) delete mappings[ids.pop()];
  while (ids.length && new TextEncoder().encode(JSON.stringify(mappings)).length > MAX_TOTAL_BYTES) delete mappings[ids.pop()];
  await chrome.storage.session.set({ redactorMappings: mappings, redactorMappingIds: ids, redactorLastMappingId: mappingId });
}

async function restoreWithMapping(mappingId, input) {
  const data = await chrome.storage.session.get(["redactorMappings", "redactorLastMappingId"]);
  const id = mappingId || data.redactorLastMappingId;
  const record = data.redactorMappings && data.redactorMappings[id];
  if (!record || !Number.isFinite(record.savedAt)) return null;
  const age = Date.now() - record.savedAt;
  if (age < 0 || age > MAPPING_TTL_MS) return null;
  const mapping = record.mapping;
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) return null;
  let text = String(input == null ? "" : input);
  const entries = Object.entries(mapping);
  if (!entries.length || entries.some(([placeholder, value]) =>
    typeof placeholder !== "string" || placeholder[0] !== "[" || placeholder[placeholder.length - 1] !== "]" ||
    !/^[A-Z_]+_[0-9]+$/.test(placeholder.slice(1, -1)) || typeof value !== "string")) return null;
  // Sort by length descending to handle nested placeholders correctly
  entries.sort((a, b) => b[0].length - a[0].length);
  for (const [placeholder, value] of entries) {
    // Use replaceAll for exact replacement
    text = text.split(placeholder).join(value);
  }
  return text;
}