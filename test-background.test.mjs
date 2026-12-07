import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function makeHarness() {
  const state = { session: {}, local: {} };
  let messageHandler = null;
  const chrome = {
    runtime: {
      id: "redactor-test",
      onInstalled: { addListener() {} },
      onMessage: { addListener(handler) { messageHandler = handler; } }
    },
    contextMenus: { onClicked: { addListener() {} }, removeAll(callback) { callback(); }, create() {} },
    tabs: { sendMessage() { return Promise.resolve(); } },
    storage: {
      local: {
        async get() { return {}; },
        async set(values) { Object.assign(state.local, values); }
      },
      session: {
        async get(keys) {
          const result = {};
          for (const key of keys) if (Object.hasOwn(state.session, key)) result[key] = state.session[key];
          return structuredClone(result);
        },
        async set(values) { Object.assign(state.session, structuredClone(values)); },
        async remove(keys) { for (const key of keys) delete state.session[key]; },
        async setAccessLevel() {}
      }
    }
  };
  const context = vm.createContext({ chrome, TextEncoder, Date, Object, String, Array, JSON, Promise, Error, RegExp });
  const source = readFileSync(new URL("./background.js", import.meta.url), "utf8");
  vm.runInContext(source, context, { filename: "background.js" });
  return { context, state, internal: context, get messageHandler() { return messageHandler; } };
}

function validId(suffix) {
  return suffix.toString(16).padStart(24, "0");
}

test("stores and restores placeholder mappings in session storage", async function () {
  const { internal, state } = makeHarness();
  await internal.storeMapping(validId("a"), { "[EMAIL_1]": "person@example.com" });
  const restored = await internal.restoreWithMapping(validId("a"), "Contact [EMAIL_1]");
  assert.equal(restored, "Contact person@example.com");
  assert.ok(state.session.redactorMappings);
});

test("rejects invalid mapping IDs and malformed entries", async function () {
  const { internal } = makeHarness();
  await assert.rejects(() => internal.storeMapping("bad", { "[EMAIL_1]": "x" }));
  await assert.rejects(() => internal.storeMapping(validId("b"), { "not-a-placeholder": "x" }));
});

test("caps retained mappings to the newest twenty", async function () {
  const { internal } = makeHarness();
  for (let i = 0; i < 21; i += 1) {
    const id = validId(i);
    await internal.storeMapping(id, { "[EMAIL_1]": "value" + i + "@example.com" });
  }
  const latest = validId(20);
  const oldest = validId(0);
  assert.equal(await internal.restoreWithMapping(latest, "[EMAIL_1]"), "value20@example.com");
  assert.equal(await internal.restoreWithMapping(oldest, "[EMAIL_1]"), null);
});

test("session clear message removes all restore data", async function () {
  const { internal, state, messageHandler } = makeHarness();
  await internal.storeMapping(validId("c"), { "[EMAIL_1]": "person@example.com" });
  const response = await new Promise(resolve => {
    const asyncResponse = messageHandler({ type: "clear-mappings" }, { id: "redactor-test" }, resolve);
    assert.equal(asyncResponse, true);
  });
  assert.equal(response.ok, true);
  assert.equal(Object.hasOwn(state.session, "redactorMappings"), false);
  assert.equal(Object.hasOwn(state.session, "redactorMappingIds"), false);
  assert.equal(Object.hasOwn(state.session, "redactorLastMappingId"), false);
});

test("serializes concurrent mapping writes without losing records", async function () {
  const { internal } = makeHarness();
  await Promise.all([
    internal.storeMapping(validId("d"), { "[EMAIL_1]": "one@example.com" }),
    internal.storeMapping(validId("e"), { "[EMAIL_1]": "two@example.com" }),
    internal.storeMapping(validId("f"), { "[EMAIL_1]": "three@example.com" })
  ]);
  assert.equal(await internal.restoreWithMapping(validId("d"), "[EMAIL_1]"), "one@example.com");
  assert.equal(await internal.restoreWithMapping(validId("e"), "[EMAIL_1]"), "two@example.com");
  assert.equal(await internal.restoreWithMapping(validId("f"), "[EMAIL_1]"), "three@example.com");
});

test("expired or malformed restore mappings fail closed", async function () {
  const { internal, state } = makeHarness();
  state.session.redactorMappings = {
    old: { savedAt: 1, mapping: { "[EMAIL_1]": "old@example.com" } },
    malformed: { savedAt: Date.now(), mapping: [] }
  };
  assert.equal(await internal.restoreWithMapping(validId("old"), "[EMAIL_1]"), null);
  assert.equal(await internal.restoreWithMapping(validId("malformed"), "[EMAIL_1]"), null);
});

test("restore message reports expired mappings as unavailable", async function () {
  const { internal, messageHandler } = makeHarness();
  const response = await new Promise(resolve => {
    const keepChannelOpen = messageHandler({ type: "restore-text", mappingId: "0".repeat(24), text: "[EMAIL_1]" }, { id: "redactor-test" }, resolve);
    assert.equal(keepChannelOpen, true);
  });
  assert.equal(response.ok, false);
  assert.equal(response.text, null);
});

test("restore handles nested placeholders correctly (longer first)", async function () {
  const { internal } = makeHarness();
  await internal.storeMapping(validId("a"), { "[SECRET_1]": "a", "[SECRET_10]": "b" });
  const restored = await internal.restoreWithMapping(validId("a"), "[SECRET_1] and [SECRET_10]");
  assert.equal(restored, "a and b");
});

test("cleanup removes expired mappings on write", async function () {
  const { internal, state } = makeHarness();
  // Add an old mapping
  state.session.redactorMappings = {
    old: { savedAt: 1, mapping: { "[EMAIL_1]": "old@example.com" } }
  };
  state.session.redactorMappingIds = [validId("old")];
  // Write a new mapping - should cleanup old
  await internal.storeMapping(validId(14), { "[EMAIL_1]": "new@example.com" });
  const data = await internal.chrome.storage.session.get(["redactorMappingIds"]);
  assert.ok(!data.redactorMappingIds.includes(validId("old")));
});

test("write queue handles errors without losing subsequent writes", async function () {
  const { internal } = makeHarness();
  // First write fails (invalid ID)
  await assert.rejects(() => internal.storeMapping("bad", { "[EMAIL_1]": "x" }));
  // Second write should still work
  await internal.storeMapping(validId(16), { "[EMAIL_1]": "good@example.com" });
  const restored = await internal.restoreWithMapping(validId(16), "[EMAIL_1]");
  assert.equal(restored, "good@example.com");
});