import test from "node:test";
import assert from "node:assert/strict";
import "../redactor.js";

const Redactor = globalThis.Redactor;

test("redacts email addresses", function () {
  const result = Redactor.redactText("Contact me at person@example.com");
  assert.equal(result.total, 1);
  assert.match(result.text, /\[EMAIL_1\]/);
  assert.equal(result.mapping["[EMAIL_1]"], "person@example.com");
});

test("redacts multiple data types in one pass", function () {
  const input = "Email person@example.com, phone 512-555-0182, SSN 123-45-6789";
  const result = Redactor.redactText(input);
  assert.equal(result.total, 3);
  assert.match(result.text, /\[EMAIL_1\]/);
  assert.match(result.text, /\[PHONE_1\]/);
  assert.match(result.text, /\[SSN_1\]/);
});

test("redacts OpenAI-style API key patterns", function () {
  const value = "sk-proj-abcdefghijklmnopqrstuvwxyz123456";
  const result = Redactor.redactText("api key: " + value);
  assert.ok(result.total >= 1);
  assert.ok(!result.text.includes(value));
});

test("redacts GitHub and AWS token patterns", function () {
  const gh = "ghp_abcdefghijklmnopqrstuvwxyz1234567890";
  const aws = "AKIA1234567890ABCDEF";
  const result = Redactor.redactText(gh + " " + aws);
  assert.equal(result.total, 2);
  assert.ok(!result.text.includes(gh));
  assert.ok(!result.text.includes(aws));
});

test("detects JWT-like strings", function () {
  const token = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.signaturepart123456";
  const result = Redactor.redactText("Authorization: " + token);
  assert.equal(result.total, 1);
  assert.ok(!result.text.includes(token));
});

test("detects a valid Luhn card number but not an invalid one", function () {
  const valid = Redactor.redactText("Card 4111 1111 1111 1111");
  const invalid = Redactor.redactText("Reference 4111 1111 1111 1112");
  assert.equal(valid.total, 1);
  assert.equal(valid.matches[0].type, "CARD");
  assert.equal(invalid.total, 0);
});

test("does not partially redact inside an email match", function () {
  const result = Redactor.redactText("name+tag@example.com");
  assert.equal(result.total, 1);
  assert.equal(result.matches[0].type, "EMAIL");
});

test("restores placeholders using the returned mapping", function () {
  const input = "Send to person@example.com";
  const result = Redactor.redactText(input);
  assert.equal(Redactor.restoreText(result.text, result.mapping), input);
});

test("recognizes explicit redactor instructions", function () {
  assert.equal(Redactor.isRedactorCommand("Use the redactor to redact this first"), true);
  assert.equal(Redactor.isRedactorCommand("Please summarize this article"), false);
});

test("returns unchanged text when no supported pattern is found", function () {
  const input = "Hello, please help me organize these notes.";
  const result = Redactor.redactText(input);
  assert.equal(result.total, 0);
  assert.equal(result.text, input);
});