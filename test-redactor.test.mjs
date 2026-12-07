import test from "node:test";
import assert from "node:assert/strict";
import "./redactor.js";
const Redactor = globalThis.Redactor;

test("redacts email addresses", function () {
  const result = Redactor.redactText("Contact me at person@example.com");
  assert.equal(result.total, 1);
  assert.equal(result.text, "Contact me at [EMAIL_1]");
  assert.equal(result.mapping["[EMAIL_1]"], "person@example.com");
});
test("redacts multiple data types in one pass", function () {
  const result = Redactor.redactText("Email person@example.com, phone 512-555-0182, SSN 123-45-6789");
  assert.equal(result.total, 3);
  assert.match(result.text, /\[EMAIL_1\]/);
  assert.match(result.text, /\[PHONE_1\]/);
  assert.match(result.text, /\[SSN_1\]/);
});
test("redacts common API provider key formats", function () {
  const stripe = "sk" + "_live_" + "A".repeat(24);
  const slack = "xox" + "b-" + "123456789012-1234567890123-" + "a".repeat(24);
  const google = "AIza" + "A".repeat(35);
  const values = [
    "sk-proj-abcdefghijklmnopqrstuvwxyz123456",
    stripe,
    "ghp_" + "a".repeat(36),
    "AKIA1234567890ABCDEF",
    slack,
    google
  ];
  for (const value of values) {
    const result = Redactor.redactText("credential=" + value);
    assert.ok(result.total >= 1, "expected a match for " + value.slice(0, 5));
    assert.ok(!result.text.includes(value));
  }
});
test("detects bearer tokens and JWT-like strings", function () {
  const bearerValue = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bearer = "Bearer " + bearerValue;
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.signaturepart123456";
  const result = Redactor.redactText("Authorization: " + bearer + " " + jwt);
  assert.ok(!result.text.includes(bearerValue));
  assert.ok(!result.text.includes(jwt));
});
test("validates credit card numbers with Luhn", function () {
  assert.equal(Redactor.redactText("Card 4111 1111 1111 1111").matches[0].type, "CARD");
  assert.equal(Redactor.redactText("Reference 4111 1111 1111 1112").total, 0);
});
test("rejects structurally invalid SSNs", function () {
  assert.equal(Redactor.redactText("SSN 123-45-6789").total, 1);
  assert.equal(Redactor.redactText("SSN 000-45-6789").total, 0);
  assert.equal(Redactor.redactText("SSN 666-45-6789").total, 0);
  assert.equal(Redactor.redactText("SSN 123-00-6789").total, 0);
});
test("avoids overlap and preserves whole email matches", function () {
  const result = Redactor.redactText("name+tag@example.com and sk-proj-abcdefghijklmnopqrstuvwxyz123456");
  assert.equal(result.total, 2);
  assert.equal(result.matches[0].type, "EMAIL");
  assert.equal(result.matches[1].type, "API_KEY");
});
test("does not collide with literal placeholders", function () {
  const result = Redactor.redactText("Literal [EMAIL_1], contact person@example.com");
  assert.equal(result.text, "Literal [EMAIL_1], contact [EMAIL_2]");
  assert.equal(Redactor.restoreText(result.text, result.mapping), "Literal [EMAIL_1], contact person@example.com");
});
test("redacts a credential value even when it equals its field name", function () {
  const result = Redactor.redactText("password=password");
  assert.equal(result.text, "password=[SECRET_1]");
  assert.equal(result.mapping["[SECRET_1]"], "password");
});
test("restores replacement metacharacters literally", function () {
  const mapping = { "[EMAIL_1]": "value$&\\suffix@example.com" };
  assert.equal(Redactor.restoreText("Contact [EMAIL_1]", mapping), "Contact value$&\\suffix@example.com");
});
test("recognizes imperative redactor commands, not discussions", function () {
  assert.equal(Redactor.isRedactorCommand("Use the redactor to redact this first"), true);
  assert.equal(Redactor.isRedactorCommand("Please use Redactor on the following text"), true);
  assert.equal(Redactor.isRedactorCommand("Could you use the redactor on this draft?"), true);
  assert.equal(Redactor.isRedactorCommand("Can you please redact the following using my redactor?"), true);
  assert.equal(Redactor.isRedactorCommand("ChatGPT, use the redactor on this draft"), true);
  assert.equal(Redactor.isRedactorCommand("Please summarize this article"), false);
  assert.equal(Redactor.isRedactorCommand("I do not want you to use the redactor"), false);
  assert.equal(Redactor.isRedactorCommand("How do I use the redactor?"), false);
});
test("leaves text unchanged when no supported pattern is found", function () {
  const input = "Hello, please help me organize these notes.";
  const result = Redactor.redactText(input);
  assert.equal(result.total, 0);
  assert.equal(result.text, input);
});
test("does not mutate caller input", function () {
  const input = "person@example.com";
  Redactor.redactText(input);
  assert.equal(input, "person@example.com");
});
test("creates cryptographically random mapping identifiers", function () {
  assert.match(Redactor.makeMappingId(), /^[a-f0-9]{24}$/);
});
test("restore handles nested placeholders correctly (longer first)", function () {
  const mapping = { "[SECRET_1]": "a", "[SECRET_10]": "b" };
  // Should replace [SECRET_10] before [SECRET_1]
  assert.equal(Redactor.restoreText("[SECRET_1] and [SECRET_10]", mapping), "a and b");
});
test("SECRET pattern requires minimum entropy (6 chars)", function () {
  const result = Redactor.redactText("password=short");
  assert.equal(result.total, 0);
  const result2 = Redactor.redactText("password=longenoughsecret");
  assert.equal(result2.total, 1);
});
test("TOKEN pattern removed - no false positives on hashes", function () {
  const sha1 = "a".repeat(40);
  const uuid = "12345678123456781234567812345678";
  const result = Redactor.redactText("hash=" + sha1 + " uuid=" + uuid);
  assert.equal(result.total, 0);
});
test("restore with special characters in placeholder values", function () {
  const mapping = { "[SECRET_1]": "value.with.dots@example.com" };
  assert.equal(Redactor.restoreText("Contact [SECRET_1]", mapping), "Contact value.with.dots@example.com");
});
test("SECRET pattern captures base64-like secrets", function () {
  const secret = "YWJjZGVmZ2hpamtsbW5vcA==";
  const result = Redactor.redactText("api_key=" + secret);
  assert.ok(result.total >= 1);
  assert.ok(!result.text.includes(secret));
});
test("restore with special characters in placeholder values", function () {
  const mapping = { "[SECRET_1]": "value$&\\suffix@example.com" };
  assert.equal(Redactor.restoreText("Contact [SECRET_1]", mapping), "Contact value$&\\suffix@example.com");
});