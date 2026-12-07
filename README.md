# Redactor — AI Privacy Assistant

Redactor is a Chrome/Edge Manifest V3 extension prototype. It performs pattern-based detection and replacement in the browser before supported AI chat composers submit text.

## Supported AI websites
- ChatGPT: `chatgpt.com` and `chat.openai.com`
- Google Gemini: `gemini.google.com`
- Claude: `claude.ai`
- Microsoft Copilot: `copilot.microsoft.com`
- Perplexity: `perplexity.ai`

Provider interfaces change frequently. Site selectors and send controls may need maintenance; test each site after installing or updating.

## Install locally
1. Download this branch as a ZIP and extract it.
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the extracted project folder containing `manifest.json`.
5. Reload any AI chat tabs already open.

## How to use Redactor

### Automatic protection
As you type in a supported composer, Redactor scans for supported patterns. In the default **Preview and approve** mode, it pauses a send when matches are present and shows an editable preview. Review the result, then replace the draft or choose the explicit **Send original** action.

### Ask for redaction in your prompt
Start a prompt with wording such as:

> Use the redactor to redact the following before I send it: my email is name@example.com.

The browser extension recognizes the command locally. It applies its own local patterns to the entire outgoing draft. In approval mode, the preview opens before submission. The AI service itself does not call the extension or run a native plugin tool.

### Manual redaction
Open the extension popup, paste text, and choose **Preview redaction**. Copy the redacted result or insert it into a supported AI composer. On supported sites, you can select text from a chat response, right-click, and choose **Redact selected text with Redactor**; the preview can then be inserted into the draft.

### Direct insert mode
This optional mode applies only when a prompt begins with an explicit Redactor command. The first send is blocked, detected values are replaced directly in the composer, and the user must review and send the redacted draft. It does not silently auto-submit modified text.

## Detection coverage
Patterns include private keys, JWT-like strings, OpenAI-style keys, Stripe keys, Google API keys, GitHub tokens, Slack tokens, AWS access-key IDs, bearer tokens, credential key/value pairs, structurally plausible US SSNs, emails, Luhn-valid card numbers, US phone numbers, and street addresses. Generic hexadecimal strings are intentionally not classified as secrets because that creates false positives on hashes and identifiers; label a hex credential (for example, `api_key=...`) for key/value detection.

Pattern matching is not comprehensive. It may miss names, uncommon identifiers, credentials in unusual formats, other countries' personal identifiers, and context-dependent sensitive facts. False positives are also possible. Always review the result.

## Local data and privacy
- Detection and replacement run in extension JavaScript. The redaction engine does not call a remote AI service or project server.
- The review controls run inside a closed Shadow DOM so ordinary page scripts cannot inspect the extension's preview or buttons.
- The AI provider's page still owns the chat composer and can observe its contents while you type. Redactor cannot protect against provider/page scripts, other extensions, input logging, or page-side draft syncing; it is designed to reduce accidental submission, not to make the provider unable to see typed text.
- Reversible placeholder mappings are stored in `chrome.storage.session`, local to the browser extension session and **not encrypted by this project**.
- Mappings expire after one hour, are capped by count and storage size, and can be cleared in the popup.
- Do not treat session storage as a password vault. Someone with access to the browser profile or extension debugging context may be able to inspect extension data.
- The extension only processes text from the supported composer or text you explicitly select/paste; it does not scan chat history or uploaded files.

## Known limitations
- This is a browser extension prototype, not a native ChatGPT/Gemini/Claude plugin or API integration.
- Command recognition is local phrase matching. It does not grant the AI model a tool call.
- Response text is redacted when the user selects it and invokes the context-menu action; automatic whole-response scanning is not implemented.
- Send interception is scoped to supported composers found inside the submitted form; controls outside a matching form may require pressing Enter or manually reviewing the replaced draft.
- The content script maintains one active-composer state per tab; pages with multiple simultaneous composers are not fully isolated from one another.
- CI currently runs detector, manifest, and storage regression tests. It does not yet run browser-level extension tests against mocked or live AI composer pages.
- Provider-specific composer controls vary and have not yet been validated against every live site/version.
- The extension does not guarantee that all sensitive data will be detected or blocked. Keep approval mode enabled for normal use.
- The explicit **Send original** action intentionally bypasses redaction; use it only after checking the text.

## Tests
Requires Node.js 20 or later:

```sh
node --test test-redactor.test.mjs test-extension.test.mjs test-background.test.mjs
```

CI runs the detector, extension, and background-storage regression suites on pushes and pull requests.

## Project files
- `manifest.json` — extension configuration
- `background.js` — context menu, settings, and bounded session-only mappings
- `redactor.js` — shared local detection and replacement engine
- `content.js` — AI composer adapters, send guard, selection workflow, and approval UI
- `popup.html`, `popup.css`, `popup.js` — manual redaction and settings
- `test-redactor.test.mjs`, `test-extension.test.mjs`, `test-background.test.mjs` — detector, manifest, settings, and storage regression tests
- `text-viewer.html` — original standalone viewer, preserved
