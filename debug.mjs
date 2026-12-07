import "./redactor.js";
const Redactor = globalThis.Redactor;

// Debug: what matches the SHA1 hash?
const sha1 = 'a'.repeat(40);
const uuid = '12345678123456781234567812345678';
const text = 'hash=' + sha1 + ' uuid=' + uuid;
const result = Redactor.collectMatches(text);
console.log('Matches for hash+uuid:', JSON.stringify(result, null, 2));

// Debug password=password
const result2 = Redactor.collectMatches('password=password');
console.log('Password matches:', JSON.stringify(result2, null, 2));

// Full redact
const result3 = Redactor.redactText('password=password');
console.log('Full redact:', JSON.stringify(result3, null, 2));