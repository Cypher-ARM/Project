(function () {
  "use strict";
  if (window.__redactorContentLoaded) return;
  window.__redactorContentLoaded = true;

  const FALLBACK_SELECTORS = "textarea:not([disabled]):not([readonly]),[contenteditable='true'],[role='textbox'][contenteditable='true']";
  const HOST_SELECTORS = {
    "chatgpt.com": "#prompt-textarea,[data-testid='prompt-textarea'],form [contenteditable='true'],textarea",
    "chat.openai.com": "#prompt-textarea,[data-testid='prompt-textarea'],form [contenteditable='true'],textarea",
    "gemini.google.com": "rich-textarea [contenteditable='true'],.ql-editor,[role='textbox'][contenteditable='true']",
    "claude.ai": ".ProseMirror[contenteditable='true'],div[contenteditable='true'][data-placeholder],form [contenteditable='true']",
    "copilot.microsoft.com": "textarea,[contenteditable='true'],[role='textbox'][contenteditable='true']",
    "www.perplexity.ai": "textarea,[contenteditable='true'],[role='textbox'][contenteditable='true']",
    "perplexity.ai": "textarea,[contenteditable='true'],[role='textbox'][contenteditable='true']"
  };
  let settings = { autoProtect: true, mode: "approval" };
  // Track per-composer state instead of single global state
  const composerStates = new Map();
  let overlay = null, badge = null, bypassNextSend = false, scanTimer = null, previewKind = "draft";
  let directReadyText = null, directReadyTimer = null;

  function applySettings(value) {
    if (!value || typeof value !== "object") return;
    settings = { autoProtect: value.autoProtect !== false, mode: value.mode === "direct" ? "direct" : "approval" };
  }
  chrome.runtime.sendMessage({ type: "redactor-settings" }).then(applySettings).catch(() => {});
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || (!changes.autoProtect && !changes.mode)) return;
    chrome.runtime.sendMessage({ type: "redactor-settings" }).then(applySettings).catch(() => {});
  });

  function selectorsForHost() { return HOST_SELECTORS[location.hostname] || FALLBACK_SELECTORS; }
  function isEditable(element) {
    if (!element || element.nodeType !== 1 || (element.closest && element.closest("#redactor-root"))) return false;
    if (element.matches("textarea,input")) return !element.disabled && !element.readOnly;
    return element.matches("[contenteditable='true'],[role='textbox'][contenteditable='true'],.ql-editor");
  }
  function isSupportedComposer(element) { return isEditable(element) && element.matches(selectorsForHost()); }
  function queryComposer(container) {
    if (!container) return null;
    const selectors = selectorsForHost().split(",");
    for (const selector of selectors) {
      const candidate = container.querySelector(selector.trim());
      if (isSupportedComposer(candidate)) return candidate;
    }
    return null;
  }
  function findComposer(from) {
    if (isSupportedComposer(from)) return from;
    if (from && from.closest) {
      const found = from.closest(selectorsForHost());
      if (isSupportedComposer(found)) return found;
    }
    // Check if previously active composer is still valid
    if (composerStates.has(activeComposer) && isSupportedComposer(activeComposer) && document.contains(activeComposer)) {
      return activeComposer;
    }
    // Fall back to active element
    if (isSupportedComposer(document.activeElement)) return document.activeElement;
    // Last resort: query main content area
    const main = document.querySelector("main") || document.body;
    return queryComposer(main);
  }
  function getComposerState(composer) {
    if (!composer) return null;
    if (!composerStates.has(composer)) {
      composerStates.set(composer, {
        latestText: "",
        latestResult: null,
        latestMappingId: null,
        latestMappingTokens: [],
        draftHasRedaction: false,
        directReadyText: null,
        directReadyTimer: null,
        activeComposer: null,
      });
    }
    return composerStates.get(composer);
  }
  function readText(element) {
    if (!element) return "";
    if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) return element.value || "";
    return element.innerText || element.textContent || "";
  }
  function writeText(element, text) {
    if (!element || !isEditable(element)) return false;
    const value = String(text);
    if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
      const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
      if (!descriptor || !descriptor.set) return false;
      descriptor.set.call(element, value);
    } else {
      // For contenteditable, preserve formatting where possible
      element.focus();
      const selection = window.getSelection();
      if (selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        range.selectNodeContents(element);
        range.deleteContents();
        range.insertNode(document.createTextNode(value));
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      } else {
        element.replaceChildren(document.createTextNode(value));
      }
    }
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  function getSendButton(composer) {
    const form = composer && composer.closest("form");
    if (form) {
      const button = form.querySelector("button[type='submit'],button[aria-label*='send' i],[data-testid*='send' i]");
      if (button) return button;
    }
    // Search more specifically - look near the composer
    const nearby = composer.parentElement?.querySelector("button[aria-label*='send' i],button[data-testid*='send' i],button[type='submit']");
    if (nearby) return nearby;
    return document.querySelector("button[aria-label*='send' i],button[data-testid*='send' i]");
  }
  function stopSend(event) {
    event.preventDefault();
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
  }
  function armSendBypass() {
    bypassNextSend = true;
    // Use microtasks to ensure bypass clears after current event loop
    queueMicrotask(() => { bypassNextSend = false; });
  }

  function ensureUI() {
    if (document.getElementById("redactor-root")) return;
    const root = document.createElement("div");
    root.id = "redactor-root";
    root.innerHTML = [
      '<button id="redactor-badge" type="button">Redactor</button>',
      '<div id="redactor-panel" role="dialog" aria-modal="true" aria-labelledby="redactor-title">',
      '<div id="redactor-card"><h2 id="redactor-title">Review redaction</h2>',
      '<p>Detected information is replaced locally. Review the result before it is used in your AI chat.</p>',
      '<textarea id="redactor-preview" spellcheck="false" aria-label="Redacted preview"></textarea>',
      '<div id="redactor-count"></div><div class="redactor-actions">',
      '<button class="redactor-primary" id="redactor-replace" type="button">Replace draft</button>',
      '<button class="redactor-secondary" id="redactor-copy" type="button">Copy redacted text</button>',
      '<button class="redactor-primary" id="redactor-send" type="button">Replace &amp; send</button>',
      '<button class="redactor-secondary" id="redactor-restore" type="button">Restore last redaction</button>',
      '<button class="redactor-secondary" id="redactor-cancel" type="button">Cancel</button>',
      '<button class="redactor-danger" id="redactor-original" type="button">Send original</button>',
      '</div></div></div>'
    ].join("");
    document.documentElement.appendChild(root);
    badge = root.querySelector("#redactor-badge");
    overlay = root.querySelector("#redactor-panel");

    badge.addEventListener("click", () => { if (activeComposer && latestText) openPreview(activeComposer, latestText, latestResult, "draft"); });
    root.querySelector("#redactor-replace").addEventListener("click", () => {
      if (!activeComposer) return;
      const replacement = overlay.querySelector("#redactor-preview").value;
      if (writeText(activeComposer, replacement)) {
        const state = getComposerState(activeComposer);
        state.draftHasRedaction = state.latestMappingTokens.some(token => replacement.includes(token));
        state.latestText = replacement;
        closePreview();
        showToast("Redacted text placed in the draft. Review it before sending.");
      } else showToast("Could not update this composer. Copy the preview instead.");
    });
    root.querySelector("#redactor-copy").addEventListener("click", async () => {
      const value = overlay.querySelector("#redactor-preview").value;
      try { await navigator.clipboard.writeText(value); showToast("Redacted text copied."); }
      catch (_) { const field = overlay.querySelector("#redactor-preview"); field.focus(); field.select(); showToast("Select the preview and copy it manually."); }
    });
    root.querySelector("#redactor-send").addEventListener("click", () => {
      if (!activeComposer) return;
      const replacement = overlay.querySelector("#redactor-preview").value;
      if (!writeText(activeComposer, replacement)) return showToast("Could not update this composer.");
      closePreview();
      armSendBypass();
      const sendButton = getSendButton(activeComposer);
      if (sendButton) sendButton.click();
      else {
        const form = activeComposer.closest("form");
        if (form && form.requestSubmit) form.requestSubmit();
        else showToast("Draft replaced. Press Send when ready.");
      }
    });
    root.querySelector("#redactor-restore").addEventListener("click", async () => {
      if (!activeComposer) return;
      const state = getComposerState(activeComposer);
      if (!state.latestMappingId) return;
      try {
        const response = await chrome.runtime.sendMessage({ type: "restore-text", mappingId: state.latestMappingId, text: readText(activeComposer) });
        if (response && response.ok && writeText(activeComposer, response.text)) {
          state.draftHasRedaction = false;
          state.latestMappingId = null;
          state.latestMappingTokens = [];
          state.latestText = response.text;
          closePreview();
          showToast("Last redaction restored in this draft.");
        } else showToast("No matching session mapping was found.");
      } catch (_) { showToast("Could not restore this session mapping."); }
    });
    root.querySelector("#redactor-cancel").addEventListener("click", closePreview);
    root.querySelector("#redactor-original").addEventListener("click", () => {
      if (!activeComposer) return;
      closePreview();
      armSendBypass();
      const sendButton = getSendButton(activeComposer);
      if (sendButton) sendButton.click();
      else {
        const form = activeComposer.closest("form");
        if (form && form.requestSubmit) form.requestSubmit();
      }
    });
    overlay.addEventListener("click", event => { if (event.target === overlay) closePreview(); });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && overlay.style.display === "flex") closePreview();
    });
  }

  function showToast(message) {
    ensureUI();
    badge.textContent = message;
    badge.style.display = "block";
    window.setTimeout(() => { if (badge) badge.textContent = "Redactor"; }, 2600);
  }
  async function saveMapping(result) {
    const mappingId = Redactor.makeMappingId();
    const state = getComposerState(activeComposer);
    state.latestMappingTokens = result && result.mapping ? Object.keys(result.mapping) : [];
    if (result.total) {
      try {
        const stored = await chrome.runtime.sendMessage({ type: "store-mapping", mappingId, mapping: result.mapping });
        if (!stored || !stored.ok) showToast("Could not save the local restore mapping. Redacted output is still available.");
      } catch (_) { showToast("Could not save the local restore mapping. Redacted output is still available."); }
    }
    state.latestMappingId = mappingId;
  }
  async function openPreview(composer, text, result, kind) {
    ensureUI();
    previewKind = kind || "draft";
    activeComposer = composer || findComposer();
    const state = getComposerState(activeComposer);
    state.latestText = text;
    state.latestResult = result || Redactor.redactText(text);
    const preserveDraftMapping = previewKind === "draft" && state.draftHasRedaction && state.latestMappingTokens.some(token => String(text).includes(token));
    if (!preserveDraftMapping) await saveMapping(state.latestResult);
    const preview = overlay.querySelector("#redactor-preview");
    preview.value = state.latestResult.text;
    const count = overlay.querySelector("#redactor-count");
    count.textContent = state.latestResult.total
      ? state.latestResult.total + " item(s) detected: " + Object.keys(state.latestResult.counts).map(key => key.replace(/_/g, " ") + " (" + state.latestResult.counts[key] + ")").join(", ")
      : "No supported patterns detected. Review the text yourself before proceeding.";
    rootPreviewControls();
    overlay.style.display = "flex";
    preview.focus();
  }
  function rootPreviewControls() {
    const sending = previewKind === "send";
    overlay.querySelector("#redactor-send").hidden = !sending;
    overlay.querySelector("#redactor-original").hidden = !sending;
    overlay.querySelector("#redactor-replace").disabled = !activeComposer;
    const state = getComposerState(activeComposer);
    const canRestore = previewKind === "draft" && state.draftHasRedaction && !!activeComposer && !!state.latestMappingId && state.latestMappingTokens.some(token => readText(activeComposer).includes(token));
    overlay.querySelector("#redactor-restore").hidden = !canRestore;
    overlay.querySelector("#redactor-restore").disabled = !canRestore;
  }

  function scanComposer(composer) {
    if (!isSupportedComposer(composer) || !document.contains(composer)) return;
    const text = readText(composer);
    const result = Redactor.redactText(text);
    const command = Redactor.isRedactorCommand(text);
    const state = getComposerState(composer);
    state.latestText = text;
    state.latestResult = result;
    ensureUI();
    const mappingStillInDraft = state.draftHasRedaction && state.latestMappingTokens.some(token => text.includes(token));
    state.draftHasRedaction = mappingStillInDraft;
    if (result.total || command || mappingStillInDraft) {
      badge.textContent = mappingStillInDraft ? "Redaction applied · click to manage" : (command ? "Redactor command detected · review" : "Redactor found " + result.total + " item(s)");
      badge.style.display = "block";
    } else badge.style.display = "none";
  }
  function interceptSend(event, composer) {
    if (bypassNextSend || !isSupportedComposer(composer)) return;
    const text = readText(composer);
    const state = getComposerState(composer);
    // Direct mode: allow the exact redacted draft through once
    if (state.directReadyText && text === state.directReadyText) {
      state.directReadyText = null;
      if (state.directReadyTimer) window.clearTimeout(state.directReadyTimer);
      return;
    }
    if (state.directReadyText && text !== state.directReadyText) {
      state.directReadyText = null;
      if (state.directReadyTimer) window.clearTimeout(state.directReadyTimer);
    }
    if (!text.trim()) return;
    const result = Redactor.redactText(text);
    const command = Redactor.isRedactorCommand(text);
    if (!result.total && !command) return;
    if (!command && !settings.autoProtect) return;

    if (settings.mode === "direct" && command && result.total) {
      stopSend(event);
      writeText(composer, result.text);
      saveMapping(result);
      state.draftHasRedaction = Object.keys(result.mapping).some(token => result.text.includes(token));
      state.latestText = result.text;
      state.directReadyText = readText(composer);
      window.clearTimeout(state.directReadyTimer);
      state.directReadyTimer = window.setTimeout(() => { state.directReadyText = null; }, 10000);
      showToast("Redacted draft inserted. Review it, then send again.");
      return;
    }
    stopSend(event);
    openPreview(composer, text, result, "send");
  }

  document.addEventListener("input", event => {
    if (!isSupportedComposer(event.target)) return;
    const state = getComposerState(event.target);
    if (state.directReadyText && readText(event.target) !== state.directReadyText) {
      state.directReadyText = null;
      window.clearTimeout(state.directReadyTimer);
    }
    activeComposer = event.target;
    window.clearTimeout(scanTimer);
    scanTimer = window.setTimeout(() => scanComposer(event.target), 120);
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.shiftKey || event.altKey || event.isComposing) return;
    const composer = findComposer(event.target);
    if (composer && readText(composer).trim()) interceptSend(event, composer);
  }, true);
  document.addEventListener("submit", event => {
    const composer = findComposer(event.target);
    if (composer) interceptSend(event, composer);
  }, true);
  document.addEventListener("click", event => {
    const target = event.target && event.target.closest ? event.target.closest("button,[role='button']") : null;
    if (!target || target.closest("#redactor-root")) return;
    const likelySend = /send|submit/i.test(
      (target.getAttribute("aria-label") || "") + " " +
      (target.getAttribute("data-testid") || "") + " " +
      (target.getAttribute("type") || "")
    );
    if (!likelySend) return;
    const composer = findComposer();
    if (composer && readText(composer).trim()) interceptSend(event, composer);
  }, true);

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message) return false;
    if (message.type === "redact-selection") {
      const selection = String(window.getSelection ? window.getSelection() : "").trim();
      const composer = findComposer();
      openPreview(composer, selection || readText(composer), null, "selection");
      sendResponse({ ok: true });
      return true;
    }
    if (message.type === "clear-local-state") {
      composerStates.clear();
      activeComposer = null;
      latestText = "";
      latestResult = null;
      latestMappingId = null;
      latestMappingTokens = [];
      draftHasRedaction = false;
      if (overlay) overlay.style.display = "none";
      if (badge) badge.style.display = "none";
      sendResponse({ ok: true });
      return true;
    }
    if (message.type === "insert-text") {
      const composer = findComposer();
      if (composer && writeText(composer, message.text || "")) sendResponse({ ok: true });
      else sendResponse({ ok: false, reason: "No supported chat composer found." });
      return true;
    }
    if (message.type === "redact-response") {
      // New message type for AI response redaction
      const responseText = message.text || "";
      const composer = findComposer();
      if (!responseText.trim()) {
        sendResponse({ ok: false, reason: "No response text provided." });
        return true;
      }
      openPreview(composer, responseText, null, "response");
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });
  ensureUI();
})();