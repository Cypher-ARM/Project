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
  let activeComposer = null, latestText = "", latestResult = null, latestMappingId = null, latestMappingTokens = [];
  let uiHost = null;
  let overlay = null, badge = null, bypassNextSend = false, scanTimer = null, previewKind = "draft", draftHasRedaction = false;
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
  function findComposer(from, allowFallback = true) {
    if (isSupportedComposer(from)) return from;
    if (from && typeof from.querySelector === "function") {
      const contained = queryComposer(from);
      if (contained) return contained;
    }
    if (from && from.closest) {
      const found = from.closest(selectorsForHost());
      if (isSupportedComposer(found)) return found;
      const form = from.matches && from.matches("form") ? from : from.closest("form");
      if (form) {
        const formComposer = queryComposer(form);
        if (formComposer) return formComposer;
      }
    }
    // Submit/click events must not fall back to a stale editor elsewhere on the page.
    if (!allowFallback) return null;
    if (isSupportedComposer(activeComposer) && document.contains(activeComposer)) return activeComposer;
    if (isSupportedComposer(document.activeElement)) return document.activeElement;
    const main = document.querySelector("main") || document.body;
    return queryComposer(main);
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
      element.focus();
      element.replaceChildren(document.createTextNode(value));
    }
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  function getSendButton(composer) {
    const form = composer && composer.closest("form");
    if (!form) return null;
    const buttons = form.querySelectorAll("button[type='submit'],button[aria-label*='send' i],[data-testid*='send' i]");
    return Array.from(buttons).find(button => !button.disabled && !button.hidden) || null;
  }
  function stopSend(event) {
    event.preventDefault();
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
  }
  function armSendBypass() {
    bypassNextSend = true;
    window.setTimeout(() => { bypassNextSend = false; }, 0);
  }

  function ensureUI() {
    if (uiHost && document.contains(uiHost)) return;
    uiHost = document.createElement("div");
    const shadow = uiHost.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      :host {
        all: initial;
        position: fixed;
        inset: 0;
        z-index: 2147483000;
        pointer-events: none;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        color: #172033;
      }
      #redactor-root { all: initial; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #172033; pointer-events: none; }
      #redactor-root * { box-sizing: border-box; }
      #redactor-badge {
        position: fixed; z-index: 2147483000; right: 18px; bottom: 18px;
        border: 1px solid #cbd5e1; border-radius: 999px; background: #fff; color: #172033;
        padding: 9px 13px; font: 600 12px system-ui; box-shadow: 0 4px 18px #0f172a20;
        cursor: pointer; display: none; max-width: 80vw; pointer-events: auto;
      }
      #redactor-panel {
        position: fixed; z-index: 2147483001; inset: 0; background: #0f172a99;
        display: none; align-items: center; justify-content: center; padding: 18px; pointer-events: auto;
      }
      #redactor-card {
        width: min(620px, 100%); max-height: 85vh; overflow: auto; background: #fff;
        border-radius: 16px; padding: 20px; box-shadow: 0 22px 80px #0005; color: #172033;
      }
      #redactor-card h2 { font: 700 19px system-ui; margin: 0 0 7px; }
      #redactor-card p { font: 13px/1.5 system-ui; color: #475569; margin: 0 0 14px; }
      #redactor-preview {
        width: 100%; min-height: 130px; max-height: 38vh; resize: vertical; border: 1px solid #cbd5e1;
        border-radius: 10px; padding: 12px; font: 13px/1.5 ui-monospace, monospace; color: #172033;
        background: #f8fafc; white-space: pre-wrap;
      }
      .redactor-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
      .redactor-actions button { border: 0; border-radius: 9px; padding: 10px 13px; font: 600 12px system-ui; cursor: pointer; }
      .redactor-primary { background: #1d4ed8; color: white; }
      .redactor-secondary { background: #e2e8f0; color: #172033; }
      .redactor-danger { background: #fee2e2; color: #991b1b; }
      #redactor-count { font: 12px system-ui; color: #475569; margin-top: 9px; }
      #redactor-root [hidden] { display: none !important; }
    `;
    shadow.appendChild(style);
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
    shadow.appendChild(root);
    document.documentElement.appendChild(uiHost);
    badge = root.querySelector("#redactor-badge");
    overlay = root.querySelector("#redactor-panel");

    badge.addEventListener("click", () => { if (latestText) openPreview(activeComposer, latestText, latestResult, "draft"); });
    root.querySelector("#redactor-replace").addEventListener("click", () => {
      if (!activeComposer) return;
      const replacement = overlay.querySelector("#redactor-preview").value;
      if (writeText(activeComposer, replacement)) {
        draftHasRedaction = latestMappingTokens.some(token => replacement.includes(token));
        latestText = replacement;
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
      if (!activeComposer || !latestMappingId) return;
      try {
        const response = await chrome.runtime.sendMessage({ type: "restore-text", mappingId: latestMappingId, text: readText(activeComposer) });
        if (response && response.ok && writeText(activeComposer, response.text)) {
          draftHasRedaction = false;
          latestMappingId = null;
          latestMappingTokens = [];
          latestText = response.text;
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
    latestMappingTokens = result && result.mapping ? Object.keys(result.mapping) : [];
    if (result.total) {
      try {
        const stored = await chrome.runtime.sendMessage({ type: "store-mapping", mappingId, mapping: result.mapping });
        if (!stored || !stored.ok) showToast("Could not save the local restore mapping. Redacted output is still available.");
      } catch (_) { showToast("Could not save the local restore mapping. Redacted output is still available."); }
    }
    latestMappingId = mappingId;
  }
  async function openPreview(composer, text, result, kind) {
    ensureUI();
    previewKind = kind || "draft";
    activeComposer = composer || findComposer();
    latestText = text;
    latestResult = result || Redactor.redactText(text);
    const preserveDraftMapping = previewKind === "draft" && draftHasRedaction && latestMappingTokens.some(token => String(text).includes(token));
    if (!preserveDraftMapping) await saveMapping(latestResult);
    const preview = overlay.querySelector("#redactor-preview");
    preview.value = latestResult.text;
    const count = overlay.querySelector("#redactor-count");
    count.textContent = latestResult.total
      ? latestResult.total + " item(s) detected: " + Object.keys(latestResult.counts).map(key => key.replace(/_/g, " ") + " (" + latestResult.counts[key] + ")").join(", ")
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
    const canRestore = previewKind === "draft" && draftHasRedaction && !!activeComposer && !!latestMappingId && latestMappingTokens.some(token => readText(activeComposer).includes(token));
    overlay.querySelector("#redactor-restore").hidden = !canRestore;
    overlay.querySelector("#redactor-restore").disabled = !canRestore;
  }

  function scanComposer(composer) {
    if (!isSupportedComposer(composer) || !document.contains(composer)) return;
    const text = readText(composer);
    const result = Redactor.redactText(text);
    const command = Redactor.isRedactorCommand(text);
    activeComposer = composer;
    latestText = text;
    latestResult = result;
    ensureUI();
    const mappingStillInDraft = draftHasRedaction && latestMappingTokens.some(token => text.includes(token));
    draftHasRedaction = mappingStillInDraft;
    if (result.total || command || mappingStillInDraft) {
      badge.textContent = mappingStillInDraft ? "Redaction applied · click to manage" : (command ? "Redactor command detected · review" : "Redactor found " + result.total + " item(s)");
      badge.style.display = "block";
    } else badge.style.display = "none";
  }
  function interceptSend(event, composer) {
    if (bypassNextSend || !isSupportedComposer(composer)) return;
    const text = readText(composer);
    // The first send in direct mode is paused while placeholders are inserted.
    // Let the user's next send pass through all capture-phase guards.
    if (directReadyText && text === directReadyText) {
      window.clearTimeout(directReadyTimer);
      directReadyTimer = window.setTimeout(() => { directReadyText = null; }, 0);
      return;
    }
    if (directReadyText && text !== directReadyText) {
      directReadyText = null;
      window.clearTimeout(directReadyTimer);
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
      draftHasRedaction = Object.keys(result.mapping).some(token => result.text.includes(token));
      latestText = result.text;
      directReadyText = readText(composer);
      window.clearTimeout(directReadyTimer);
      directReadyTimer = window.setTimeout(() => { directReadyText = null; }, 10000);
      showToast("Redacted draft inserted. Review it, then send again.");
      return;
    }
    stopSend(event);
    openPreview(composer, text, result, "send");
  }

  document.addEventListener("input", event => {
    if (!isSupportedComposer(event.target)) return;
    if (directReadyText && readText(event.target) !== directReadyText) {
      directReadyText = null;
      window.clearTimeout(directReadyTimer);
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
    const composer = findComposer(event.target, false);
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
    const composer = findComposer(target, false);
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
      window.clearTimeout(scanTimer);
      window.clearTimeout(directReadyTimer);
      scanTimer = null;
      directReadyTimer = null;
      directReadyText = null;
      bypassNextSend = false;
      activeComposer = null;
      latestText = "";
      latestResult = null;
      latestMappingId = null;
      latestMappingTokens = [];
      draftHasRedaction = false;
      if (overlay) {
        overlay.style.display = "none";
        const preview = overlay.querySelector("#redactor-preview");
        if (preview) preview.value = "";
      }
      if (badge) {
        badge.style.display = "none";
        badge.textContent = "Redactor";
      }
      sendResponse({ ok: true });
      return true;
    }
    if (message.type === "insert-text") {
      const composer = findComposer();
      if (composer && writeText(composer, message.text || "")) sendResponse({ ok: true });
      else sendResponse({ ok: false, reason: "No supported chat composer found." });
      return true;
    }
    return false;
  });
  ensureUI();
})();