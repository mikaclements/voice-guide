import assert from "node:assert/strict";
import { test } from "node:test";
import { readHidden, saveHidden } from "./hidden.ts";

const memory = (stored?: string) => {
  const items = new Map<string, string>();
  if (stored !== undefined) items.set("voice-guide.hidden-conversations", stored);
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
  };
};

test("hidden conversations saved are read back on the next visit, and none are hidden at first", () => {
  const store = memory();
  assert.deepEqual(readHidden(store), []);
  saveHidden(["c1", "c2"], store);
  assert.deepEqual(readHidden(store), ["c1", "c2"]);
});

test("a stored value that isn't a list of IDs hides nothing, and an entry that isn't an ID is skipped", () => {
  for (const stored of ["not json", '{"c1":true}', "null"]) {
    assert.deepEqual(readHidden(memory(stored)), [], stored);
  }
  assert.deepEqual(readHidden(memory('["c1",2,null]')), ["c1"]);
});

test("a browser refusing storage hides nothing and saving there throws nothing", () => {
  const refusing = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  };
  assert.deepEqual(readHidden(refusing), []);
  assert.doesNotThrow(() => saveHidden(["c1"], refusing));
});
