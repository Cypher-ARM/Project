import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("Manifest V3 declares required runtime files", function () {
  const manifest = JSON.parse(read("./manifest.json"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes("storage"));
  assert.ok(manifest.permissions.includes("contextMenus"));
  assert.ok(existsSync(new URL(manifest.background.service_worker, import.meta.url)));
  assert.ok(existsSync(new URL(manifest.action.default_popup, import.meta.url)));
  for (const script of manifest.content_scripts[0].js) {
    assert.ok(existsSync(new URL("./" + script, import.meta.url)), "missing content script " + script);
  }
  for (const css of manifest.content_scripts[0].css || []) {
    assert.ok(existsSync(new URL("./" + css, import.meta.url)), "missing content stylesheet " + css);
  }
});
test("extension JavaScript files parse successfully", function () {
  for (const path of ["redactor.js", "background.js", "content.js", "popup.js"]) {
    assert.doesNotThrow(() => new vm.Script(read("./" + path), { filename: path }), path);
  }
});
test("supported AI sites are included in the content script match list", function () {
  const manifest = JSON.parse(read("./manifest.json"));
  const matches = manifest.content_scripts[0].matches.join(" ");
  for (const host of ["chatgpt.com", "gemini.google.com", "claude.ai", "copilot.microsoft.com", "perplexity.ai"]) {
    assert.ok(matches.includes(host), "manifest missing " + host);
  }
});
test("content scripts refresh settings when extension storage changes", function () {
  const content = read("./content.js");
  assert.ok(content.includes("chrome.storage.onChanged.addListener"));
  assert.match(content, /areaName !== "local"/);
});
test("popup treats an expired restore mapping as unavailable", function () {
  const popup = read("./popup.js");
  assert.match(popup, /restore mapping expired or was cleared/);
  assert.ok(popup.includes('response && response.ok && typeof response.text === "string"'));
});
test("send-button fallback prefers the last active composer over the first page match", function () {
  const content = read("./content.js");
  assert.ok(content.includes("isSupportedComposer(activeComposer) && document.contains(activeComposer)"));
  assert.ok(content.indexOf("isSupportedComposer(activeComposer)") < content.indexOf("isSupportedComposer(document.activeElement)"));
});
test("direct mode records an exact redacted draft for one subsequent send", function () {
  const content = read("./content.js");
  assert.ok(content.includes('if (directReadyText && text === directReadyText) {'));
  assert.ok(content.includes('directReadyTimer = window.setTimeout(() => { directReadyText = null; }, 0)'));
  assert.match(content, /window\.clearTimeout\(directReadyTimer\)/);
});
test("permissions are restricted to storage and context menus", function () {
  const manifest = JSON.parse(read("./manifest.json"));
  assert.deepEqual(manifest.permissions, ["storage", "contextMenus"]);
});

test("send interception does not fall back to a stale composer for unrelated forms", function () {
  const content = read("./content.js");
  assert.ok(content.includes("function findComposer(from, allowFallback = true)"));
  assert.ok(content.includes("if (!allowFallback) return null;"));
  assert.ok(content.includes('findComposer(event.target, false)'));
  assert.match(content, /function getSendButton\(composer\)[\s\S]*?if \(!form\) return null;/);
  assert.doesNotMatch(content, /return document\.querySelector\("button\[aria-label\*=/);
});


test("review UI is isolated in a closed shadow root", function () {
  const content = read("./content.js");
  assert.ok(content.includes('attachShadow({ mode: "closed" })'));
  assert.ok(content.includes("shadow.appendChild(style)"));
  assert.ok(content.includes("shadow.appendChild(root)"));
  assert.ok(!content.includes('document.getElementById("redactor-root")'));
});


test("popup invalidates stale previews when source text changes", function () {
  const popup = read("./popup.js");
  assert.match(popup, /source\.addEventListener\("input"/);
  assert.match(popup, /function invalidatePreview\(\)/);
  assert.match(popup, /Text changed\. Scan again/);
});

test("popup allows copying and inserting unchanged text when no patterns match", function () {
  const popup = read("./popup.js");
  assert.match(popup, /copyButton\.disabled = !redacted\.text/);
  assert.match(popup, /insertButton\.disabled = !redacted\.text/);
  assert.match(popup, /No supported patterns found\. You can still copy or insert the unchanged text/);
});

test("popup exposes accessible labels and a compact settings disclosure", function () {
  const html = read("./popup.html");
  assert.match(html, /aria-label="Text to redact"/);
  assert.match(html, /aria-label="Redacted text preview"/);
  assert.match(html, /<details class="settings">/);
  assert.match(html, /aria-live="polite"/);
});
