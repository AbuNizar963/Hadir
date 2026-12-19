import assert from "node:assert/strict";
import test from "node:test";
import { validateEmployeePhone } from "../../src/employee-self-profile-validation.ts";

test("accepts international and locally formatted phone numbers", () => {
  assert.deepEqual(validateEmployeePhone("+90 (532) 123-45-67"), {
    ok: true,
    phone: "+90 (532) 123-45-67",
  });
  assert.deepEqual(validateEmployeePhone("0750 123 4567"), {
    ok: true,
    phone: "0750 123 4567",
  });
});

test("trims whitespace and normalizes Arabic-Indic digits", () => {
  assert.deepEqual(validateEmployeePhone("  +٩٦٤ ٧٧٠ ١٢٣ ٤٥٦٧  "), {
    ok: true,
    phone: "+964 770 123 4567",
  });
  assert.deepEqual(validateEmployeePhone("  +964 770 123 4567  "), {
    ok: true,
    phone: "+964 770 123 4567",
  });
});

test("rejects missing, malformed, and out-of-range phone numbers", () => {
  for (const value of ["", "   ", "123456", "1234567890123456", "123abc4567", "+-1234567", 123456789]) {
    assert.equal(validateEmployeePhone(value).ok, false, String(value));
  }
});
