export type EmployeePhoneValidation =
  | { ok: true; phone: string }
  | { ok: false; error: string };

/**
 * Keep the employee-entered display format while validating a usable phone
 * number. Spaces, hyphens and parentheses are accepted for readability.
 */
export function validateEmployeePhone(value: unknown): EmployeePhoneValidation {
  if (typeof value !== "string") {
    return { ok: false, error: "رقم الهاتف غير صالح." };
  }

  const enteredPhone = value.trim();
  const phone = enteredPhone.replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
  });
  if (!phone || phone.length > 24) {
    return { ok: false, error: "أدخل رقم هاتف صحيحًا لا يتجاوز 24 محرفًا." };
  }

  if (!/^\+?[0-9](?:[0-9\s().-]*[0-9])$/.test(phone)) {
    return { ok: false, error: "رقم الهاتف يحتوي على محارف غير مسموح بها." };
  }

  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) {
    return { ok: false, error: "يجب أن يحتوي رقم الهاتف على 7 إلى 15 رقمًا." };
  }

  return { ok: true, phone };
}
