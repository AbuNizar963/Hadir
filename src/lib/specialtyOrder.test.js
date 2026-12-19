import assert from "node:assert/strict";
import test from "node:test";
import {
  createSpecialtyOrderIndex,
  normalizeSpecialtyOrderKey,
  sortSpecialtiesByConfiguredOrder,
} from "./specialtyOrder.ts";

test("selected daily roster specialties follow the exact configured settings order", () => {
  const configured = ["رئيس قسم", "ضابط مناوب", "أعلى", "برقيات"];
  const selected = ["برقيات", "أعلى", "ضابط مناوب", "رئيس قسم"];

  assert.deepEqual(sortSpecialtiesByConfiguredOrder(selected, configured), configured);
});

test("specialty ordering tolerates whitespace and Unicode normalization differences", () => {
  const configured = ["رئيس قسم", "ضابط مناوب", "برقيات"];
  const selected = ["برقيات  ", "ضابط   مناوب", "رئيس قسم"];

  assert.deepEqual(sortSpecialtiesByConfiguredOrder(selected, configured), [
    "رئيس قسم",
    "ضابط   مناوب",
    "برقيات  ",
  ]);
  assert.equal(normalizeSpecialtyOrderKey(" ضابط   مناوب "), "ضابط مناوب");
  assert.deepEqual([...createSpecialtyOrderIndex(configured).keys()], configured);
});

test("unknown specialties remain visible and sort consistently after configured ones", () => {
  const selected = ["غير معروف", "برقيات", "اختصاص آخر", "رئيس قسم"];
  assert.deepEqual(
    sortSpecialtiesByConfiguredOrder(selected, ["رئيس قسم", "برقيات"]),
    ["رئيس قسم", "برقيات", "اختصاص آخر", "غير معروف"],
  );
});
