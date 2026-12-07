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

### Clipboard redaction bridge (Ctrl+Shift+R)
When chatting with an AI assistant, ask it to wrap text for redaction:

> Please wrap the following in :::REDACT::: ... :::END::: so I can redact it: my API key is sk-abc123

The AI will respond with:
```
:::REDACT:::
my API key is sk-abc123
:::END:::
```

Copy that response, switch to the Redactor extension (or any page with the extension loaded), and press **Ctrl+Shift+R**. The clipboard will be replaced with redacted text:
```
my API key is [API_KEY_1]
```

Paste back into the chat. The bridge auto-detects:
- API keys (OpenAI, Anthropic, Stripe, GitHub, Google, AWS, Slack)
- Bearer tokens and JWTs
- Emails
- Long hex/base64 strings (likely secrets)

### Manual redaction
Open the extension popup, paste text, and choose **Preview redaction**. Copy the redacted result or insert it into a supported AI composer. On supported sites, you can select text from a chat response, right-click, and choose **Redact selected text with Redactor**; the preview can then be inserted into the draft.

### Response redaction
Select any AI response text, right-click, and choose **Redact selected text with Redactor**. The preview opens with the selected text redacted. You can then copy or insert the result.

### Direct insert mode
This optional mode applies only when a prompt begins with an explicit Redactor command. The first send is blocked, detected values are replaced directly in the composer, and the user must review and send the redacted draft. It does not silently auto-submit modified text.

**Note:** In direct mode, after the first send is blocked and the draft is redacted, you must send again. The extension allows exactly one subsequent send with the exact redacted text. If you edit the draft before the second send, it will be scanned again.

## Detection coverage
Patterns include private keys, JWT-like strings, OpenAI-style keys, Stripe keys, Google API keys, GitHub tokens, Slack tokens, AWS access-key IDs, bearer tokens, credential key/value pairs, structurally plausible US SSNs, emails, Luhn-valid card numbers, US phone numbers, street addresses, and long hexadecimal tokens.

Pattern matching is not comprehensive. It may miss names, uncommon identifiers, credentials in unusual formats, other countries' personal identifiers, and context-dependent sensitive facts. False positives are also possible. Always review the result.

## Local data and privacy
- Detection and replacement run in extension JavaScript. The redaction engine does not call a remote AI service or project server.
- Reversible placeholder mappings are stored in `chrome.storage.session`, local to the browser profile and **not encrypted by this project**.
- Mappings expire after one hour of inactivity, are capped at 20 entries and 2 MB total, and can be cleared in the popup.
- Do not treat session storage as a password vault. Someone with access to the browser profile or extension debugging context may be able to inspect extension data.
- The extension only processes text from the supported composer or text you explicitly select/paste; it does not scan chat history or uploaded files.
- No external network requests are made. No analytics or telemetry.

## Known limitations
- This is a browser extension prototype, not a native ChatGPT/Gemini/Claude plugin or API integration.
- Command recognition is local phrase matching. It does not grant the AI model a tool call.
- Response text is redacted only when the user selects it and invokes the context-menu action; automatic whole-response scanning is not implemented.
- Provider-specific composer controls vary and have not been validated against every live site/version.
- The extension tracks one active composer per tab; multiple composers on the same page (e.g., ChatGPT sidebar + main chat) may not all be protected simultaneously.
- Direct mode uses exact-text matching for the follow-up send; any edit to the redacted draft will trigger re-scanning.
- Contenteditable composers lose rich formatting (bold, links, code blocks) when text is replaced.
- Shadow DOM composers are not detected.
- The extension does not guarantee that all sensitive data will be detected or blocked. Keep approval mode enabled for normal use.
- The explicit **Send original** action intentionally bypasses redaction; use it only after checking the text.

## Tests
Requires Node.js 20 or later:

```sh
node --test test-redactor.test.mjs test-extension.test.mjs test-background.test.mjs
```

CI runs the detector, extension, and background-storage regression suites on pushes and pull requests.

Browser integration tests (requires Playwright):
```sh
npx playwright install chromium
npx playwright test test-browser.test.mjs
```

## Project files
- `manifest.json` — extension configuration
- `background.js` — context menu, settings, and bounded session-only mappings
- `redactor.js` — shared local detection and replacement engine
- `content.js` — AI composer adapters, send guard, selection workflow, and approval UI
- `popup.html`, `popup.css`, `popup.js` — manual redaction and settings
- `test-redactor.test.mjs`, `test-extension.test.mjs`, `test-background.test.mjs` — detector, manifest, settings, and storage regression tests
- `test-browser.test.mjs` — browser integration tests for the standalone text viewer
- `text-viewer.html` — original standalone viewer, preserved