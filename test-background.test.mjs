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
  return { context, state, get messageHandler() { return messageHandler; } };
}

test("stores and restores placeholder mappings in session storage", async function () {
  const { context, state } = makeHarness();
  await context.storeMapping("a".repeat(24), { "[EMAIL_1]": "person@example.com" });
  const restored = await context.restoreWithMapping("a".repeat(24), "Contact [EMAIL_1]");
  assert.equal(restored, "Contact person@example.com");
  assert.ok(state.session.redactorMappings);
});

test("rejects invalid mapping IDs and malformed entries", async function () {
  const { context } = makeHarness();
  await assert.rejects(() => context.storeMapping("bad", { "[EMAIL_1]": "x" }));
  await assert.rejects(() => context.storeMapping("b".repeat(24), { "not-a-placeholder": "x" }));
});

test("caps retained mappings to the newest twenty", async function () {
  const { context } = makeHarness();
  for (let i = 0; i < 21; i += 1) {
    const id = i.toString(16).padStart(24, "0");
    await context.storeMapping(id, { "[EMAIL_1]": "value" + i + "@example.com" });
  }
  const latest = "14".padStart(24, "0");
  const oldest = "0".repeat(24);
  assert.equal(await context.restoreWithMapping(latest, "[EMAIL_1]"), "value20@example.com");
  assert.equal(await context.restoreWithMapping(oldest, "[EMAIL_1]"), "[EMAIL_1]");
});

test("session clear message removes all restore data", async function () {
  const { context, state, messageHandler } = makeHarness();
  await context.storeMapping("c".repeat(24), { "[EMAIL_1]": "person@example.com" });
  const response = await new Promise(resolve => {
    const asyncResponse = messageHandler({ type: "clear-mappings" }, { id: "redactor-test" }, resolve);
    assert.equal(asyncResponse, true);
  });
  assert.deepEqual(response, { ok: true });
  assert.equal(Object.hasOwn(state.session, "redactorMappings"), false);
  assert.equal(Object.hasOwn(state.session, "redactorMappingIds"), false);
  assert.equal(Object.hasOwn(state.session, "redactorLastMappingId"), false);
});