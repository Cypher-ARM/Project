(function (root) {
  "use strict";

  const PATTERNS = [
    { type: "PRIVATE_KEY", priority: 120, regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
    { type: "JWT", priority: 115, regex: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g },
    { type: "API_KEY", priority: 110, regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b/g },
    { type: "GITHUB_TOKEN", priority: 108, regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
    { type: "AWS_KEY", priority: 108, regex: /\bAKIA[0-9A-Z]{16}\b/g },
    { type: "SECRET", priority: 105, regex: /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret)\b\s*[:=]\s*["']?([^\s"',;]{6,})/gi, capture: 1 },
    { type: "SSN", priority: 100, regex: /\b\d{3}-\d{2}-\d{4}\b/g },
    { type: "EMAIL", priority: 95, regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
    { type: "CARD", priority: 90, regex: /\b(?:\d[ -]*?){13,19}\b/g, validate: isValidCard },
    { type: "PHONE", priority: 80, regex: /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g },
    { type: "ADDRESS", priority: 70, regex: /\b\d{1,6}\s+[A-Z0-9.' -]{2,48}\s(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Way|Place|Pl)\b/gi },
    { type: "TOKEN", priority: 50, regex: /\b[a-f0-9]{40,}\b/gi }
  ];

  function isValidCard(value) {
    const digits = value.replace(/\D/g, "");
    if (digits.length < 13 || digits.length > 19) return false;
    let sum = 0;
    let doubleDigit = false;
    for (let i = digits.length - 1; i >= 0; i -= 1) {
      let n = Number(digits[i]);
      if (doubleDigit) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
      doubleDigit = !doubleDigit;
    }
    return sum % 10 === 0;
  }

  function collectMatches(text) {
    const candidates = [];
    for (const pattern of PATTERNS) {
      pattern.regex.lastIndex = 0;
      let match;
      while ((match = pattern.regex.exec(text)) !== null) {
        let value = match[0];
        let start = match.index;
        if (pattern.capture) {
          const captured = match[pattern.capture];
          start += match[0].lastIndexOf(captured);
          value = captured;
        }
        if (value && (!pattern.validate || pattern.validate(value))) {
          candidates.push({
            type: pattern.type,
            value,
            start,
            end: start + value.length,
            priority: pattern.priority
          });
        }
        if (match[0].length === 0) pattern.regex.lastIndex += 1;
      }
    }

    candidates.sort(function (a, b) {
      return a.start - b.start || b.priority - a.priority || (b.end - b.start) - (a.end - a.start);
    });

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
    const matches = collectMatches(text);
    const counts = {};
    const mapping = {};
    let output = "";
    let cursor = 0;

    for (const match of matches) {
      counts[match.type] = (counts[match.type] || 0) + 1;
      const placeholder = "[" + match.type + "_" + counts[match.type] + "]";
      output += text.slice(cursor, match.start) + placeholder;
      mapping[placeholder] = match.value;
      match.placeholder = placeholder;
      cursor = match.end;
    }
    output += text.slice(cursor);

    return {
      text: output,
      matches: matches.map(function (m) {
        return { type: m.type, placeholder: m.placeholder, start: m.start, end: m.end };
      }),
      mapping,
      counts,
      total: matches.length
    };
  }

  function restoreText(input, mapping) {
    let text = String(input == null ? "" : input);
    if (!mapping || typeof mapping !== "object") return text;
    const keys = Object.keys(mapping).sort(function (a, b) { return b.length - a.length; });
    for (const placeholder of keys) {
      const escaped = placeholder.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
      text = text.replace(new RegExp(escaped, "g"), function () { return String(mapping[placeholder]); });
    }
    return text;
  }

  function isRedactorCommand(input) {
    const text = String(input == null ? "" : input);
    return /\b(?:use|run|apply|activate|invoke)\s+(?:the\s+)?(?:privacy\s+)?redactor\b/i.test(text) ||
      /\bredact\s+(?:this|the following|that)\s+(?:with|using)\s+(?:my\s+)?redactor\b/i.test(text);
  }

  function makeMappingId() {
    const bytes = new Uint8Array(12);
    if (root.crypto && root.crypto.getRandomValues) {
      root.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  root.Redactor = {
    redactText,
    restoreText,
    collectMatches,
    isRedactorCommand,
    makeMappingId,
    isValidCard
  };
})(globalThis);