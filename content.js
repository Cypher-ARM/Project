(function () {
  "use strict";
  if (window.__redactorContentLoaded) return;
  window.__redactorContentLoaded = true;

  const SELECTORS = [
    "textarea",
    "[contenteditable='true']",
    "[role='textbox']",
    "rich-textarea [contenteditable]",
    ".ql-editor"
  ].join(",");
  let settings = { autoProtect: true, mode: "approval" };
  let activeComposer = null;
  let latestText = "";
  let latestResult = null;
  let latestMappingId = null;
  let overlay = null;
  let badge = null;
  let bypassNextSend = false;
  let scanTimer = null;

  chrome.runtime.sendMessage({ type: "redactor-settings" }).then(function (result) {
    if (result) settings = result;
  }).catch(function () {});

  function isEditable(element) {
    if (!element || element.nodeType !== 1) return false;
    if (element.closest && element.closest("#redactor-root")) return false;
    return element.matches("textarea,[contenteditable='true'],[role='textbox'],rich-textarea [contenteditable],.ql-editor");
  }

  function findComposer(from) {
    if (isEditable(from)) return from;
    if (from && from.closest) {
      const found = from.closest(SELECTORS);
      if (isEditable(found)) return found;
    }
    const focused = document.activeElement;
    if (isEditable(focused)) return focused;
    return document.querySelector(SELECTORS);
  }

  function readText(element) {
    if (!element) return "";
    if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) return element.value || "";
    return element.innerText || element.textContent || "";
  }

  function writeText(element, text) {
    if (!element) return false;
    const value = String(text);
    if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
      const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, "value").set;
      setter.call(element, value);
    } else {
      element.focus();
      element.textContent = value;
    }
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function armSendBypass() {
    bypassNextSend = true;
    window.setTimeout(function () { bypassNextSend = false; }, 0);
  }

  function getSendButton(composer) {
    const form = composer && composer.closest("form");
    if (form) {
      const formButton = form.querySelector("button[type='submit'],button[aria-label*='send' i],[data-testid*='send' i]");
      if (formButton) return formButton;
    }
    return document.querySelector("button[aria-label*='send' i],button[data-testid*='send' i]");
  }

  function ensureUI() {
    if (document.getElementById("redactor-root")) return;
    const root = document.createElement("div");
    root.id = "redactor-root";
    root.innerHTML = [
      '<style>',
      '#redactor-root{all:initial;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#172033}',
      '#redactor-root *{box-sizing:border-box}',
      '#redactor-badge{position:fixed;z-index:2147483000;right:18px;bottom:18px;border:1px solid #cbd5e1;border-radius:999px;background:#fff;color:#172033;padding:9px 13px;font:600 12px system-ui;box-shadow:0 4px 18px #0f172a20;cursor:pointer;display:none}',
      '#redactor-panel{position:fixed;z-index:2147483001;inset:0;background:#0f172a99;display:none;align-items:center;justify-content:center;padding:18px}',
      '#redactor-card{width:min(620px,100%);max-height:85vh;overflow:auto;background:#fff;border-radius:16px;padding:20px;box-shadow:0 22px 80px #0005;color:#172033}',
      '#redactor-card h2{font:700 19px system-ui;margin:0 0 7px}',
      '#redactor-card p{font:13px/1.5 system-ui;color:#475569;margin:0 0 14px}',
      '#redactor-preview{width:100%;min-height:130px;max-height:38vh;resize:vertical;border:1px solid #cbd5e1;border-radius:10px;padding:12px;font:13px/1.5 ui-monospace,monospace;color:#172033;background:#f8fafc;white-space:pre-wrap}',
      '.redactor-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}',
      '.redactor-actions button{border:0;border-radius:9px;padding:10px 13px;font:600 12px system-ui;cursor:pointer}',
      '.redactor-primary{background:#1d4ed8;color:white}.redactor-secondary{background:#e2e8f0;color:#172033}.redactor-danger{background:#fee2e2;color:#991b1b}',
      '#redactor-count{font:12px system-ui;color:#475569;margin-top:9px}',
      '</style>',
      '<button id="redactor-badge" type="button">Redactor</button>',
      '<div id="redactor-panel" role="dialog" aria-modal="true" aria-labelledby="redactor-title">',
      '<div id="redactor-card">',
      '<h2 id="redactor-title">Review redaction</h2>',
      '<p>Detected information is replaced locally. Review the result before it is used in your AI chat.</p>',
      '<textarea id="redactor-preview" spellcheck="false" aria-label="Redacted preview"></textarea>',
      '<div id="redactor-count"></div>',
      '<div class="redactor-actions">',
      '<button class="redactor-primary" id="redactor-replace" type="button">Replace draft</button>',
      '<button class="redactor-primary" id="redactor-send" type="button">Replace &amp; send</button>',
      '<button class="redactor-secondary" id="redactor-restore" type="button">Restore last redaction</button>',
      '<button class="redactor-secondary" id="redactor-cancel" type="button">Cancel</button>',
      '<button class="redactor-danger" id="redactor-original" type="button">Send original</button>',
      '</div></div></div>'
    ].join("");
    document.documentElement.appendChild(root);
    badge = root.querySelector("#redactor-badge");
    overlay = root.querySelector("#redactor-panel");

    badge.addEventListener("click", function () {
      if (latestText) openPreview(activeComposer, latestText, latestResult);
    });
    root.querySelector("#redactor-replace").addEventListener("click", function () {
      if (activeComposer && latestResult) {
        writeText(activeComposer, overlay.querySelector("#redactor-preview").value);
        closePreview();
        showToast("Redacted text placed in the draft. Review it before sending.");
      }
    });
    root.querySelector("#redactor-send").addEventListener("click", function () {
      if (!activeComposer || !latestResult) return;
      writeText(activeComposer, overlay.querySelector("#redactor-preview").value);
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
    root.querySelector("#redactor-restore").addEventListener("click", async function () {
      if (!activeComposer) return;
      try {
        const response = await chrome.runtime.sendMessage({
          type: "restore-text",
          mappingId: latestMappingId,
          text: readText(activeComposer)
        });
        if (response && response.ok) {
          writeText(activeComposer, response.text);
          closePreview();
          showToast("Last redaction restored in this draft.");
        } else showToast("No matching session mapping was found.");
      } catch (_) { showToast("Could not restore this session mapping."); }
    });
    root.querySelector("#redactor-cancel").addEventListener("click", closePreview);
    root.querySelector("#redactor-original").addEventListener("click", function () {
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
    overlay.addEventListener("click", function (event) {
      if (event.target === overlay) closePreview();
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && overlay.style.display === "flex") closePreview();
    });
  }

  function showToast(message) {
    ensureUI();
    badge.textContent = message;
    badge.style.display = "block";
    window.setTimeout(function () {
      if (badge) badge.textContent = "Redactor";
    }, 2600);
  }

  async function saveMapping(result) {
    const mappingId = Redactor.makeMappingId();
    if (result.total) {
      try {
        await chrome.runtime.sendMessage({
          type: "store-mapping",
          mappingId,
          mapping: result.mapping
        });
      } catch (_) {}
    }
    latestMappingId = mappingId;
  }

  async function openPreview(composer, text, result) {
    ensureUI();
    activeComposer = composer || findComposer();
    latestText = text;
    latestResult = result || Redactor.redactText(text);
    await saveMapping(latestResult);
    const preview = overlay.querySelector("#redactor-preview");
    preview.value = latestResult.text;
    const count = overlay.querySelector("#redactor-count");
    count.textContent = latestResult.total
      ? latestResult.total + " item(s) detected: " + Object.keys(latestResult.counts).map(function (key) {
          return key.replace(/_/g, " ") + " (" + latestResult.counts[key] + ")";
        }).join(", ")
      : "No supported sensitive patterns detected. Review the text yourself before proceeding.";
    overlay.style.display = "flex";
    preview.focus();
  }

  function scanComposer(composer) {
    if (!composer || !document.contains(composer)) return;
    const text = readText(composer);
    const result = Redactor.redactText(text);
    const command = Redactor.isRedactorCommand(text);
    activeComposer = composer;
    latestText = text;
    latestResult = result;
    ensureUI();
    if (result.total || command) {
      badge.textContent = command ? "Redactor command detected · review" : "Redactor found " + result.total + " item(s)";
      badge.style.display = "block";
    } else {
      badge.style.display = "none";
    }
  }

  function interceptSend(event, composer) {
    if (bypassNextSend) return;
    if (!composer) return;
    const text = readText(composer);
    if (!text.trim()) return;
    const result = Redactor.redactText(text);
    const command = Redactor.isRedactorCommand(text);
    if (!result.total && !command) return;
    if (!command && !settings.autoProtect) return;

    if (settings.mode === "direct" && command && result.total) {
      writeText(composer, result.text);
      saveMapping(result);
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    openPreview(composer, text, result);
  }

  document.addEventListener("input", function (event) {
    if (!isEditable(event.target)) return;
    activeComposer = event.target;
    window.clearTimeout(scanTimer);
    scanTimer = window.setTimeout(function () { scanComposer(event.target); }, 120);
  }, true);

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Enter" || event.shiftKey || event.altKey || event.isComposing) return;
    const composer = findComposer(event.target);
    if (!composer || !readText(composer).trim()) return;
    interceptSend(event, composer);
  }, true);

  document.addEventListener("submit", function (event) {
    const composer = findComposer(event.target);
    if (composer) interceptSend(event, composer);
  }, true);

  document.addEventListener("click", function (event) {
    const target = event.target && event.target.closest ? event.target.closest("button,[role='button']") : null;
    if (!target || target.closest("#redactor-root")) return;
    const composer = findComposer();
    if (!composer) return;
    const form = composer.closest("form");
    const likelySend = /send|submit/i.test(
      (target.getAttribute("aria-label") || "") + " " +
      (target.getAttribute("data-testid") || "") + " " +
      (target.getAttribute("type") || "")
    );
    if (likelySend) {
      if (readText(composer).trim()) interceptSend(event, composer);
    }
  }, true);

  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message) return false;
    if (message.type === "redact-selection") {
      const selection = String(window.getSelection ? window.getSelection() : "").trim();
      const composer = findComposer();
      openPreview(composer, selection || readText(composer), null);
      sendResponse({ ok: true });
      return true;
    }
    if (message.type === "insert-text") {
      const composer = findComposer();
      if (composer) {
        writeText(composer, message.text || "");
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, reason: "No supported message composer found." });
      }
      return true;
    }
    return false;
  });

  ensureUI();
})();