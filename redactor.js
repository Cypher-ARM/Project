(function (root) {
  "use strict";
  const PATTERNS = [
    { type: "PRIVATE_KEY", priority: 130, regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
    { type: "JWT", priority: 125, regex: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g },
    { type: "API_KEY", priority: 120, regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b/g },
    { type: "STRIPE_KEY", priority: 119, regex: /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
    { type: "GOOGLE_API_KEY", priority: 119, regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
    { type: "GITHUB_TOKEN", priority: 118, regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
    { type: "SLACK_TOKEN", priority: 118, regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
    { type: "AWS_KEY", priority: 118, regex: /\bAKIA[0-9A-Z]{16}\b/g },
    { type: "BEARER_TOKEN", priority: 116, regex: /\bBearer\s+([A-Za-z0-9._~+\/-]{20,}={0,2})/gi, capture: 1 },
    { type: "SECRET", priority: 115, regex: /(?:\b|^)(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret)\b\s*[:=]\s*["']?([A-Za-z0-9._~+\/-]{6,}={0,2})/gi, capture: 1 },
    { type: "SSN", priority: 110, regex: /\b\d{3}-\d{2}-\d{4}\b/g, validate: isValidSsn },
    { type: "EMAIL", priority: 105, regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
    { type: "CARD", priority: 100, regex: /\b(?:\d[ -]*?){13,19}\b/g, validate: isValidCard },
    { type: "PHONE", priority: 90, regex: /(?<!\d)(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g },
    { type: "ADDRESS", priority: 80, regex: /\b\d{1,6}\s+[A-Z0-9.' -]{2,48}\s(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Way|Place|Pl)\b/gi },
  ];

  function isValidCard(value) {
    const digits = value.replace(/\D/g, "");
    if (digits.length < 13 || digits.length > 19) return false;
    let sum = 0, doubleDigit = false;
    for (let i = digits.length - 1; i >= 0; i -= 1) {
      let n = Number(digits[i]);
      if (doubleDigit) { n *= 2; if (n > 9) n -= 9; }
      sum += n;
      doubleDigit = !doubleDigit;
    }
    return sum % 10 === 0;
  }

  function isValidSsn(value) {
    const parts = value.split("-");
    return parts.length === 3 && !/^(000|666|9\d\d)$/.test(parts[0]) && parts[1] !== "00" && parts[2] !== "0000";
  }

  function collectMatches(text) {
    const candidates = [];
    for (const pattern of PATTERNS) {
      pattern.regex.lastIndex = 0;
      let match;
      while ((match = pattern.regex.exec(text)) !== null) {
        let value = match[0], start = match.index;
        if (pattern.capture) {
          value = match[pattern.capture];
          // Find the captured value's position within the full match
          // The captured value appears after the "=" or ":" in the match
          const fullMatch = match[0];
          const capturedValue = match[pattern.capture];
          // Find the captured value AFTER the "=" or ":" in the full match
          const separatorPos = fullMatch.search(/[:=]\s*["']?/);
          let searchStart = separatorPos >= 0 ? separatorPos + 1 : 0;
          const valuePos = fullMatch.indexOf(capturedValue, searchStart);
          if (valuePos >= 0) {
            start = match.index + valuePos;
          } else {
            // Fallback: use first occurrence (shouldn't happen)
            start = match.index + fullMatch.indexOf(capturedValue);
          }
        }
        if (value && (!pattern.validate || pattern.validate(value))) {
          candidates.push({ type: pattern.type, value, start, end: start + value.length, priority: pattern.priority });
        }
        if (match[0].length === 0) {
          pattern.regex.lastIndex += 1;
        }
      }
    }
    // Sort by start position, then by priority (higher first), then by length (longer first)
    candidates.sort((a, b) => a.start - b.start || b.priority - a.priority || (b.end - b.start) - (a.end - a.start));
    const accepted = [];
    let occupiedUntil = -1;
    for (const candidate of candidates) {
      if (candidate.start < occupiedUntil) continue;
      accepted.push(candidate);
      occupiedUntil = candidate.end;
    }
    return accepted;
  }

  function redactText(input) {
    const text = String(input == null ? "" : input);
    const matches = collectMatches(text), counts = {}, mapping = {};
    let output = "", cursor = 0;
    for (const match of matches) {
      counts[match.type] = (counts[match.type] || 0) + 1;
      let placeholder = "[" + match.type + "_" + counts[match.type] + "]";
      // Ensure placeholder uniqueness - check both mapping and original text
      while (mapping[placeholder] || text.includes(placeholder)) {
        counts[match.type] += 1;
        placeholder = "[" + match.type + "_" + counts[match.type] + "]";
      }
      output += text.slice(cursor, match.start) + placeholder;
      mapping[placeholder] = match.value;
      match.placeholder = placeholder;
      cursor = match.end;
    }
    output += text.slice(cursor);
    return {
      text: output,
      matches: matches.map(m => ({ type: m.type, placeholder: m.placeholder, start: m.start, end: m.end })),
      mapping, counts, total: matches.length
    };
  }

  function escapeRegExp(value) {
    const special = ".+*?^$()[]{}|\\";
    return Array.from(value, ch => special.includes(ch) ? "\\" + ch : ch).join("");
  }

  function restoreText(input, mapping) {
    let text = String(input == null ? "" : input);
    if (!mapping || typeof mapping !== "object") return text;
    // Sort placeholders by length descending to handle nested placeholders correctly
    // e.g., [SECRET_10] before [SECRET_1]
    const placeholders = Object.keys(mapping).sort((a, b) => b.length - a.length);
    for (const placeholder of placeholders) {
      const regex = new RegExp(escapeRegExp(placeholder), "g");
      text = text.replace(regex, () => String(mapping[placeholder]));
    }
    return text;
  }

  function isRedactorCommand(input) {
    const text = String(input == null ? "" : input);
    return /^\s*(?:(?:hey|please)\s+)?(?:(?:chatgpt|gemini|claude|copilot)[,:\s]+)?(?:(?:can|could)\s+you\s+)?(?:please\s+)?(?:use|run|apply|activate|invoke)\s+(?:the\s+)?(?:privacy\s+)?redactor\b/i.test(text) ||
      /^\s*(?:(?:can|could)\s+you\s+)?(?:please\s+)?redact\s+(?:this|the following|that)\s+(?:with|using)\s+(?:my\s+)?redactor\b/i.test(text);
  }

  function makeMappingId() {
    if (!root.crypto || typeof root.crypto.getRandomValues !== "function") throw new Error("Secure random number generation is unavailable");
    const bytes = new Uint8Array(12);
    root.crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  }

  root.Redactor = { redactText, restoreText, collectMatches, isRedactorCommand, makeMappingId, isValidCard, isValidSsn };
})(globalThis);