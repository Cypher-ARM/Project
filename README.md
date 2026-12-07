# Redactor — AI Privacy Assistant

Redactor is a Manifest V3 browser extension prototype for locally detecting and replacing common sensitive-data patterns before text is sent to supported AI chat websites.

## Supported websites
- ChatGPT (\`chatgpt.com\`, \`chat.openai.com\`)
- Google Gemini (\`gemini.google.com\`)
- Claude (\`claude.ai\`)
- Microsoft Copilot (\`copilot.microsoft.com\`)
- Perplexity (\`perplexity.ai\`)

Website interfaces change. Composer detection and send interception may need updates as providers change their pages.

## Install in Chrome or Edge
1. Download or clone this repository.
2. Open \`chrome://extensions\` (or \`edge://extensions\`).
3. Turn on **Developer mode**.
4. Choose **Load unpacked**.
5. Select the project folder containing \`manifest.json\`.
6. Pin Redactor from the browser's extensions menu.

Reload already-open AI chat tabs after installation.

## Ways to use it

### Automatic protection
Type into a supported AI chat. Redactor shows an indicator when it recognizes supported patterns. In default approval mode, attempting to send a message containing detected information pauses the send and opens a preview. Choose **Replace draft** to put the redacted text in the composer, then review and send it yourself.

### AI-directed redaction
Use language such as:

> Use the redactor to redact the following before I send it: my email is name@example.com.

The extension recognizes the instruction locally. In approval mode, it opens a preview before the message is sent. The extension—not the AI model—performs the actual redaction.

### Manual redaction
Open the extension popup, paste text, and choose **Preview redaction**. Copy the result or insert it into a supported AI chat composer. You can also select text on a supported site, right-click, and choose **Redact selected text with Redactor**.

### Direct mode
Direct mode is optional and disabled by default. When enabled, an explicit redactor command with recognized matches is replaced in the composer without opening the preview. Ordinary automatic detections still pause for approval.

## Privacy design
- Detection and replacement run locally in extension JavaScript.
- No API calls or remote AI services are used by the redaction engine.
- Original-to-placeholder mappings are held in \`chrome.storage.session\` for the current browser session, not persistent local storage.
- Mappings are only used when the user explicitly selects restoration.
- The extension does not read chat history or send page text to a project server.

## Important limitations
- Pattern-based detection is not comprehensive. It can miss names, unusual identifiers, context-dependent secrets, and data that does not match supported patterns.
- False positives are possible. Always inspect the preview.
- This is not a guarantee that sensitive data will never reach an AI provider. Test the extension on each website and keep approval mode enabled.
- AI command recognition is local phrase detection, not a native plugin/tool call. AI services do not receive direct access to the extension.
- The extension edits the visible composer and does not modify previous chat messages or uploaded files.
- Some rich-text composers may change their markup or event handling. Platform adapters may need maintenance.
- Placeholder restoration is session-only. Clearing browser session data or ending the session removes the mapping.

## Tests
Requires Node.js 20 or later. Run:

\`\`\`sh
node --test test-redactor.test.mjs
\`\`\`

The tests cover pattern recognition, overlap handling, Luhn validation, restoration, and local command recognition.

## Project files
- \`manifest.json\` — extension configuration
- \`background.js\` — context menu and session-only mapping storage
- \`redactor.js\` — reusable local detection and replacement engine
- \`content.js\` — AI-site composer monitoring and approval UI
- \`popup.html\`, \`popup.css\`, \`popup.js\` — manual redaction and settings
- \`test-redactor.test.mjs\` — unit tests
- \`text-viewer.html\` — original standalone viewer, preserved
