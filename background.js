"use strict";

const MENU_ID = "redactor-selection";

chrome.runtime.onInstalled.addListener(async function () {
  chrome.contextMenus.removeAll(function () {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "Redact selected text with Redactor",
      contexts: ["selection"],
      documentUrlPatterns: [
        "https://chatgpt.com/*",
        "https://chat.openai.com/*",
        "https://gemini.google.com/*",
        "https://claude.ai/*",
        "https://copilot.microsoft.com/*",
        "https://www.perplexity.ai/*",
        "https://perplexity.ai/*"
      ]
    });
  });

  const current = await chrome.storage.local.get(["autoProtect", "mode"]);
  await chrome.storage.local.set({
    autoProtect: current.autoProtect !== false,
    mode: current.mode === "direct" ? "direct" : "approval"
  });

  if (chrome.storage.session && chrome.storage.session.setAccessLevel) {
    try {
      await chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
    } catch (_) {}
  }
});

chrome.contextMenus.onClicked.addListener(function (info, tab) {
  if (info.menuItemId !== MENU_ID || !tab || !tab.id) return;
  chrome.tabs.sendMessage(tab.id, { type: "redact-selection" }).catch(function () {});
});

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message || typeof message.type !== "string") return false;

  if (message.type === "store-mapping") {
    storeMapping(message.mappingId, message.mapping)
      .then(function () { sendResponse({ ok: true }); })
      .catch(function () { sendResponse({ ok: false }); });
    return true;
  }

  if (message.type === "restore-text") {
    restoreWithMapping(message.mappingId, message.text)
      .then(function (text) { sendResponse({ ok: true, text }); })
      .catch(function () { sendResponse({ ok: false }); });
    return true;
  }

  if (message.type === "redactor-settings") {
    chrome.storage.local.get(["autoProtect", "mode"]).then(function (settings) {
      sendResponse({
        autoProtect: settings.autoProtect !== false,
        mode: settings.mode === "direct" ? "direct" : "approval"
      });
    }).catch(function () {
      sendResponse({ autoProtect: true, mode: "approval" });
    });
    return true;
  }

  return false;
});

async function storeMapping(mappingId, mapping) {
  if (!/^[a-f0-9]{24}$/.test(String(mappingId || ""))) throw new Error("Invalid mapping ID");
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) throw new Error("Invalid mapping");
  const entries = Object.entries(mapping);
  if (entries.length > 100) throw new Error("Too many mapping entries");

  const safeMapping = {};
  for (const [key, value] of entries) {
    if (!/^\[[A-Z_]+_[0-9]+\]$/.test(key) || typeof value !== "string" || value.length > 5000) {
      throw new Error("Invalid mapping entry");
    }
    safeMapping[key] = value;
  }

  const data = await chrome.storage.session.get(["redactorMappings", "redactorMappingIds"]);
  const mappings = data.redactorMappings || {};
  let ids = data.redactorMappingIds || [];
  mappings[mappingId] = safeMapping;
  ids = [mappingId].concat(ids.filter(function (id) { return id !== mappingId; })).slice(0, 30);
  for (const id of Object.keys(mappings)) {
    if (!ids.includes(id)) delete mappings[id];
  }
  await chrome.storage.session.set({
    redactorMappings: mappings,
    redactorMappingIds: ids,
    redactorLastMappingId: mappingId
  });
}

async function restoreWithMapping(mappingId, input) {
  const data = await chrome.storage.session.get(["redactorMappings", "redactorLastMappingId"]);
  const id = mappingId || data.redactorLastMappingId;
  const mapping = data.redactorMappings && data.redactorMappings[id];
  let text = String(input == null ? "" : input);
  if (!mapping) return text;
  for (const placeholder of Object.keys(mapping).sort(function (a, b) { return b.length - a.length; })) {
    const escaped = placeholder.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
    text = text.replace(new RegExp(escaped, "g"), function () { return mapping[placeholder]; });
  }
  return text;
}