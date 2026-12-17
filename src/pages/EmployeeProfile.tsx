import { getBackendApiUrl } from "@/lib/apiUrl";
import { PHONE_COUNTRIES, getPhoneCountryFlag } from "@/data/phoneCountries";
import { ChangeEvent, FormEvent, useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { createPortal } from "react-dom";
import { currentSession } from "@/lib/auth";
import { getBackendEmployeeProfile } from "@/lib/backend";
import { compressProfileImageDataUrl } from "@/lib/imageCompression";

const API_URL = getBackendApiUrl();
const deviceId = () => localStorage.getItem("hadir.device.id") || "";
function phoneDigits(value: string) {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
  }).replace(/\D/g, "");
}
function countryForPhone(value: string) {
  const digits = phoneDigits(value.trim().replace(/^\+/, "").replace(/^00/, ""));
  const preferredCountryByDialCode: Record<string, string> = {
    "1": "US",
    "7": "RU",
    "39": "IT",
    "44": "GB",
    "47": "NO",
    "61": "AU",
    "358": "FI",
    "590": "GP",
    "599": "CW",
  };
  return [...PHONE_COUNTRIES]
    .filter((country) => digits.startsWith(country.dialCode))
    .sort((a, b) => {
      const lengthDifference = b.dialCode.length - a.dialCode.length;
      if (lengthDifference !== 0) return lengthDifference;
      const preferredCode = preferredCountryByDialCode[a.dialCode];
      if (a.code === preferredCode) return -1;
      if (b.code === preferredCode) return 1;
      return 0;
    })[0];
}

function CountryFlag({ countryCode }: { countryCode: string }) {
  const flagShapeId = useId().replace(/:/g, "");

  if (countryCode === "SY") {
    return (
      <svg
        role="img"
        aria-label="علم سوريا"
        viewBox="0 0 36 24"
        className="h-5 w-7 shrink-0 overflow-visible drop-shadow-sm"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <clipPath id={`${flagShapeId}-shape`}>
            <path d="M1 3.1 C7.8 0.8 14.2 1.5 21 2.4 C27.2 3.25 31.2 3 35 1.1 V21 C28.3 23 21.3 22.2 14 21.1 C8 20.2 4.1 21.2 1 23 Z" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${flagShapeId}-shape)`}>
          <path
            d="M0 0 H36 V8 C29.3 9.7 22.5 9.4 15.4 8.5 C9 7.6 4.2 8.1 0 9.4 Z"
            fill="#007A3D"
          />
          <path
            d="M0 9.4 C4.2 8.1 9 7.6 15.4 8.5 C22.5 9.4 29.3 9.7 36 8 V15.8 C29.3 17.5 22.5 17.3 15.4 16.4 C9 15.5 4.2 16 0 17.3 Z"
            fill="#FFFFFF"
          />
          <path
            d="M0 17.3 C4.2 16 9 15.5 15.4 16.4 C22.5 17.3 29.3 17.5 36 15.8 V24 H0 Z"
            fill="#000000"
          />
          <path
            d="M0 9.45 C4.2 8.15 9 7.65 15.4 8.55 C22.5 9.55 29.3 9.8 36 8.15"
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity="0.2"
            strokeWidth="0.35"
          />
          <g fill="#CE1126">
            <path d="M9 8.7 9.775 10.933 12.138 10.933 10.256 12.407 10.94 14.667 9 13.3 7.06 14.667 7.744 12.407 5.862 10.933 8.225 10.933Z" />
            <path d="M18 8.7 18.775 10.933 21.138 10.933 19.256 12.407 19.94 14.667 18 13.3 16.06 14.667 16.744 12.407 14.862 10.933 17.225 10.933Z" />
            <path d="M27 8.7 27.775 10.933 30.138 10.933 28.256 12.407 28.94 14.667 27 13.3 25.06 14.667 25.744 12.407 23.862 10.933 26.225 10.933Z" />
          </g>
        </g>
        <path
          d="M1 3.1 C7.8 0.8 14.2 1.5 21 2.4 C27.2 3.25 31.2 3 35 1.1 V21 C28.3 23 21.3 22.2 14 21.1 C8 20.2 4.1 21.2 1 23 Z"
          fill="none"
          stroke="#000000"
          strokeOpacity="0.22"
          strokeWidth="0.55"
        />
      </svg>
    );
  }

  return (
    <span
      aria-hidden="true"
      className="inline-flex h-5 w-7 shrink-0 items-center justify-center text-xl leading-none"
    >
      {getPhoneCountryFlag(countryCode)}
    </span>
  );
}

const EMPLOYEE_PASSWORD_MIN_LENGTH = 4;
const EMPLOYEE_PASSWORD_PATTERN = /^[A-Za-z0-9]+$/;
function isValidEmployeePassword(password: string) {
  return (
    password.length >= EMPLOYEE_PASSWORD_MIN_LENGTH &&
    EMPLOYEE_PASSWORD_PATTERN.test(password)
  );
}

type PhoneDigitLimits = { min: number; max: number };

// National significant-number lengths for the countries most commonly used
// by Hadir employees. Other countries use the E.164-safe fallback range.
const PHONE_DIGIT_LIMITS: Record<string, PhoneDigitLimits> = {
  SY: { min: 9, max: 9 },
  SA: { min: 9, max: 9 },
  AE: { min: 9, max: 9 },
  JO: { min: 9, max: 9 },
  LB: { min: 7, max: 8 },
  IQ: { min: 10, max: 10 },
  EG: { min: 10, max: 10 },
  TR: { min: 10, max: 10 },
  US: { min: 10, max: 10 },
  CA: { min: 10, max: 10 },
  GB: { min: 9, max: 10 },
  DE: { min: 10, max: 11 },
  FR: { min: 9, max: 9 },
  IT: { min: 9, max: 10 },
  ES: { min: 9, max: 9 },
  IN: { min: 10, max: 10 },
  PK: { min: 10, max: 10 },
  BD: { min: 10, max: 10 },
  AU: { min: 9, max: 9 },
};

function phoneDigitLimits(country: { code: string; dialCode: string }): PhoneDigitLimits {
  const configured = PHONE_DIGIT_LIMITS[country.code];
  if (configured) return configured;
  return { min: 7, max: Math.max(7, 15 - country.dialCode.length) };
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("تعذر قراءة الصورة."));
    reader.onerror = () => reject(new Error("تعذر قراءة الصورة من الجهاز."));
    reader.readAsDataURL(file);
  });
}
async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("تعذر تجهيز صورة الملف الشخصي."));
    reader.onerror = () => reject(new Error("تعذر قراءة صورة الملف الشخصي."));
    reader.readAsDataURL(blob);
  });
}
async function saveProfile(body: Record<string, unknown>) {
  const token = localStorage.getItem("hadir.api.token.employee") || "";
  if (!token)
    throw new Error("جلسة الموظف غير موجودة. يرجى تسجيل الدخول مرة أخرى.");
  if (typeof body.avatar === "string") {
    const profile = await getBackendEmployeeProfile();
    const blob = (() => {
      const comma = body.avatar.indexOf(",");
      if (comma < 0) throw new Error("صيغة الصورة المضغوطة غير صالحة.");
      const header = body.avatar.slice(0, comma);
      const base64 = body.avatar.slice(comma + 1);
      const mime = /^data:([^;]+);base64$/i.exec(header)?.[1] || "image/webp";
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1)
        bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    })();
    if (blob.type !== "image/webp" || blob.size <= 0 || blob.size > 100 * 1024)
      throw new Error("صورة الموظف يجب أن تكون WebP وأقل من 100 كيلوبايت.");
    const form = new FormData();
    form.append("file", blob, "avatar.webp");
    const response = await fetch(
      `${API_URL}/api/employees/${encodeURIComponent(profile.id)}/avatar`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "x-device-id": deviceId(),
        },
        body: form,
        cache: "no-store",
        credentials: "include",
      },
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(
        typeof data.error === "string"
          ? data.error
          : `تعذر حفظ الصورة الشخصية (${response.status})`,
      );
    return data as {
      ok?: boolean;
      key?: string;
      employee?: { avatar?: string | null };
    };
  }
  const profile = await getBackendEmployeeProfile();
  const employeeId = String(profile.id || "").trim();
  if (!employeeId)
    throw new Error("تعذر تحديد الموظف الحالي. يرجى تسجيل الدخول مرة أخرى.");
  const response = await fetch(`${API_URL}/api/workforce/live`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-device-id": deviceId(),
    },
    body: JSON.stringify({ ...body, employeeId }),
    cache: "no-store",
    credentials: "include",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      typeof data.error === "string" ? data.error : "تعذر حفظ الملف الشخصي",
    );
  return data as { ok?: boolean; employee?: { avatar?: string | null } };
}

export default function EmployeeProfile() {
  const navigate = useNavigate();
  const session = currentSession();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const countryPickerRef = useRef<HTMLDivElement | null>(null);
  const countryPickerPanelRef = useRef<HTMLDivElement | null>(null);
  const [name, setName] = useState(session?.name || "");
  const [jobNumber, setJobNumber] = useState(session?.jobNumber || "");
  const [phone, setPhone] = useState("");
  const [phoneCountry, setPhoneCountry] = useState("SY");
  const [countryPickerOpen, setCountryPickerOpen] = useState(false);
  const [countrySearch, setCountrySearch] = useState("");
  const [phoneSaving, setPhoneSaving] = useState(false);
  const [phoneMessage, setPhoneMessage] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [avatar, setAvatar] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [photoSaving, setPhotoSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [profileStatus, setProfileStatus] = useState<"loading" | "active" | "inactive" | "suspended" | "unavailable">("loading");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [lastSync, setLastSync] = useState("");
  const [copied, setCopied] = useState(false);
  const loadProfile = async () => {
    setLoading(true);
    setProfileStatus("loading");
    setLastSync("");
    try {
      const profile = await getBackendEmployeeProfile();
      setName(profile.name);
      setJobNumber(profile.jobNumber || session?.jobNumber || "");
      const savedPhone = String(profile.phone || "");
      const detectedCountry = countryForPhone(savedPhone);
      setPhoneCountry(detectedCountry?.code || "SY");
      const savedDigits = phoneDigits(savedPhone);
      setPhone(detectedCountry ? savedDigits.slice(detectedCountry.dialCode.length) : savedDigits);
      setProfileStatus(
        profile.status === "active" ||
          profile.status === "inactive" ||
          profile.status === "suspended"
          ? profile.status
          : "unavailable",
      );
      try {
        if (
          typeof profile.avatar === "string" &&
          profile.avatar.startsWith("data:image/")
        )
          setAvatar(profile.avatar);
        else if (profile.id) {
          const token = localStorage.getItem("hadir.api.token.employee") || "";
          const response = await fetch(
            `${API_URL}/api/employees/${encodeURIComponent(profile.id)}/avatar`,
            {
              headers: { authorization: `Bearer ${token}` },
              credentials: "include",
              cache: "no-store",
            },
          );
          if (response.ok)
            setAvatar(await blobToDataUrl(await response.blob()));
          else setAvatar(null);
        } else setAvatar(null);
      } catch {
        setAvatar(null);
      }
      setLastSync(
        new Date().toLocaleTimeString("ar-EG", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
      return true;
    } catch {
      setName(session?.name || "");
      setJobNumber(session?.jobNumber || "");
      setPhone("");
      setAvatar(null);
      setProfileStatus("unavailable");
      setLastSync("");
      setMessage("");
      setError("تعذر مزامنة بيانات الملف الشخصي. تحقق من الاتصال وأعد المحاولة.");
      return false;
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void loadProfile();
    // loadProfile intentionally uses the current authenticated session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!countryPickerOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !countryPickerRef.current?.contains(event.target) &&
        !countryPickerPanelRef.current?.contains(event.target)
      ) {
        setCountryPickerOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCountryPickerOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [countryPickerOpen]);
  useEffect(() => {
    if (!countryPickerOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [countryPickerOpen]);

  const selectedPhoneCountry =
    PHONE_COUNTRIES.find((country) => country.code === phoneCountry) ??
    PHONE_COUNTRIES[0];
  const selectedPhoneDigitLimits = phoneDigitLimits(selectedPhoneCountry);
  const normalizedCountrySearch = countrySearch.trim().toLocaleLowerCase("ar");
  const filteredPhoneCountries = PHONE_COUNTRIES.filter((country) =>
    [
      country.name,
      country.englishName,
      country.code,
      `+${country.dialCode}`,
    ].some((value) => value.toLocaleLowerCase("ar").includes(normalizedCountrySearch)),
  );
  const openPhotoPicker = () => {
    setError("");
    setMessage("");
    const input = fileInputRef.current;
    if (!input) return;
    try {
      if (typeof input.showPicker === "function") input.showPicker();
      else input.click();
    } catch {
      input.click();
    }
  };
  const photo = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("اختر صورة فقط من ألبوم الصور.");
      return;
    }
    setPhotoSaving(true);
    setError("");
    setMessage("");
    try {
      const original = await fileToDataUrl(file);
      const compressed = await compressProfileImageDataUrl(original, {
        maxWidth: 512,
        maxHeight: 512,
        quality: 0.78,
        minQuality: 0.45,
        type: "image/webp",
        maxBytes: 100 * 1024,
      });
      await saveProfile({ avatar: compressed });
      setAvatar(compressed);
      window.dispatchEvent(new Event("hadir:cloud-data-changed"));
      window.dispatchEvent(new Event("hadir:d1-view-changed"));
      setMessage(
        "تم حفظ الصورة الشخصية في خادم R2 بنجاح، وستظهر مباشرة في واجهة الحضور.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر حفظ الصورة الشخصية.");
    } finally {
      setPhotoSaving(false);
    }
  };
  const savePhone = async (event: FormEvent) => {
    event.preventDefault();
    // Do not leave a previous password validation error visible in the phone section.
    setError("");
    setMessage("");
    setPhoneError("");
    setPhoneMessage("");

    const selectedCountry = selectedPhoneCountry;
    const localDigits = phoneDigits(phone).replace(/^0+/, "");
    const normalizedPhone = selectedCountry ? "+" + selectedCountry.dialCode + localDigits : "";
    const totalDigits = phoneDigits(normalizedPhone);
    const limits = selectedCountry && phoneDigitLimits(selectedCountry);
    if (
      !selectedCountry ||
      !limits ||
      localDigits.length < limits.min ||
      localDigits.length > limits.max ||
      totalDigits.length < 7 ||
      totalDigits.length > 15
    ) {
      setPhoneError(
        `رقم ${selectedCountry?.name || "الهاتف"} يجب أن يتكون من ${
          limits?.min === limits?.max
            ? `${limits.min} أرقام`
            : `${limits?.min} إلى ${limits?.max} أرقام`
        } بعد رمز الدولة.`,
      );
      return;
    }

    setPhoneSaving(true);
    try {
      await saveProfile({ phone: normalizedPhone });
      setPhone(localDigits);
      window.dispatchEvent(new Event("hadir:cloud-data-changed"));
      window.dispatchEvent(new Event("hadir:d1-view-changed"));
      setPhoneMessage("تم حفظ رقم هاتفك بنجاح.");
    } catch (err) {
      setPhoneError(
        err instanceof Error ? err.message : "تعذر تحديث رقم الهاتف.",
      );
    } finally {
      setPhoneSaving(false);
    }
  };

  const password = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!isValidEmployeePassword(newPassword))
      return setError(
        "كلمة السر يجب أن تتكون من 4 حروف أو أكثر، باستخدام الأحرف الإنجليزية والأرقام.",
      );
    if (newPassword !== confirm) return setError("تأكيد كلمة السر غير مطابق.");
    setSaving(true);
    try {
      await saveProfile({ password: newPassword });
      setNewPassword("");
      setConfirm("");
      setShowPassword(false);
      setMessage("تم تغيير كلمة السر بنجاح");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تغيير كلمة السر");
    } finally {
      setSaving(false);
    }
  };
  const copyJobNumber = async () => {
    if (!jobNumber) return;
    try {
      await navigator.clipboard.writeText(jobNumber);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("تعذر نسخ الرقم الوظيفي.");
    }
  };
  const refresh = async () => {
    setError("");
    setMessage("");
    if (await loadProfile()) setMessage("تم تحديث بيانات الملف الشخصي.");
  };

  return (
    <>
      <main dir="rtl" className="min-h-screen bg-background p-4 sm:p-6">
      <div className="mx-auto max-w-xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => navigate(-1)}
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm font-bold"
          >
            <span aria-hidden="true">→</span> العودة
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm font-bold hover:bg-secondary disabled:opacity-50"
          >
            <span aria-hidden="true">↻</span> تحديث البيانات
          </button>
        </div>
        <section className="hud-card overflow-hidden p-6">
          <div className="flex items-center gap-4">
            <div className="relative">
              <div className="grid h-24 w-24 place-items-center overflow-hidden rounded-3xl border-2 border-primary/30 bg-primary/10 text-3xl font-black text-primary">
                {avatar ? (
                  <img
                    src={avatar}
                    alt={name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  name.charAt(0) || "م"
                )}
              </div>
              <button
                type="button"
                onClick={openPhotoPicker}
                disabled={photoSaving}
                aria-label="تغيير الصورة الشخصية"
                title="تغيير الصورة الشخصية"
                className="absolute -bottom-2 -left-2 grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground shadow-lg transition hover:scale-105 disabled:cursor-wait disabled:opacity-60"
              >
                {photoSaving ? (
                  <span className="text-xs font-black">…</span>
                ) : (
                  <span aria-hidden="true">▣</span>
                )}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.heic,.heif"
                onChange={photo}
                className="absolute h-px w-px overflow-hidden opacity-0"
                tabIndex={-1}
                aria-label="اختيار صورة من ألبوم الصور"
              />
            </div>
            <div className="min-w-0">
              <div className="text-xs text-muted-foreground">الملف الشخصي</div>
              <h1 className="text-2xl font-black truncate">{name}</h1>
              <p className="mt-1 text-xs text-muted-foreground">
                إدارة الصورة الشخصية وأمان الحساب ومعلومات الموظف.
              </p>
              <div className="mt-3 inline-flex items-center gap-2 rounded-lg bg-secondary/50 px-2.5 py-1.5 text-xs font-bold">
                <span aria-hidden="true">♙</span> موظف
              </div>
            </div>
          </div>
        </section>
        <section className="hud-card p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <div className="text-xs text-muted-foreground">
                معلومات الحساب
              </div>
              <div className="font-black mt-0.5">بيانات الموظف</div>
            </div>
            <span
              className="grid h-9 w-9 place-items-center rounded-lg bg-background/50 border border-border/50"
              aria-hidden="true"
            >
              ▥
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl border border-border/50 bg-secondary/25 p-3">
              <div className="text-[10px] text-muted-foreground">الاسم</div>
              <div className="font-bold mt-1 truncate">{name || "—"}</div>
            </div>
            <button
              type="button"
              onClick={() => void copyJobNumber()}
              className="rounded-xl border border-border/50 bg-secondary/25 p-3 text-right hover:bg-secondary/50"
            >
              <div className="text-[10px] text-muted-foreground">
                الرقم الوظيفي
              </div>
              <div className="font-bold mt-1 truncate">
                {copied ? "تم النسخ ✓" : jobNumber || "—"}
              </div>
            </button>
            <div className="rounded-xl border border-border/50 bg-secondary/25 p-3">
              <div className="text-[10px] text-muted-foreground">
                حالة الحساب
              </div>
              <div
                className={`font-bold mt-1 ${
                  profileStatus === "active"
                    ? "text-primary"
                    : profileStatus === "inactive" ||
                        profileStatus === "suspended"
                      ? "text-destructive"
                      : "text-muted-foreground"
                }`}
              >
                ● {profileStatus === "loading"
                  ? "جارٍ التحميل…"
                  : profileStatus === "active"
                    ? "نشط"
                    : profileStatus === "inactive"
                      ? "غير نشط"
                      : profileStatus === "suspended"
                        ? "موقوف"
                        : "غير متاحة"}
              </div>
            </div>
            <div className="rounded-xl border border-border/50 bg-secondary/25 p-3">
              <div className="text-[10px] text-muted-foreground">
                آخر مزامنة
              </div>
              <div className="font-bold mt-1">
                {lastSync || (loading ? "جارٍ التحميل…" : "فشلت المزامنة")}
              </div>
            </div>
          </div>
        </section>
        <section className="hud-card p-5">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
              ☎
            </span>
            <div>
              <div className="text-xs text-muted-foreground">معلومات التواصل</div>
              <h2 className="font-black mt-0.5">رقم الهاتف</h2>
            </div>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            أضف رقم هاتفك أو حدّث الرقم الحالي ليكون متاحًا ضمن بياناتك الوظيفية.
          </p>
          <form onSubmit={savePhone} className="mt-4 space-y-3">
            <label htmlFor="employee-profile-phone" className="block text-sm font-bold">
              رقم الهاتف
            </label>
            <div
              className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-2"
              dir="ltr"
            >
              <div className={`relative min-w-0 ${countryPickerOpen ? "z-50" : ""}`} ref={countryPickerRef}>
                <button
                  id="employee-profile-phone-country"
                  type="button"
                  className="input flex h-12 w-full min-w-0 items-center justify-center gap-2 px-2"
                  onClick={() => {
                    setCountryPickerOpen((open) => !open);
                    setCountrySearch("");
                  }}
                  disabled={loading || phoneSaving || profileStatus !== "active"}
                  aria-label={`الدولة: ${selectedPhoneCountry.name}، رمز الاتصال +${selectedPhoneCountry.dialCode}`}
                  aria-haspopup="dialog"
                  aria-expanded={countryPickerOpen}
                  aria-controls="employee-phone-country-options"
                >
                  <CountryFlag countryCode={selectedPhoneCountry.code} />
                  <span className="whitespace-nowrap text-sm font-bold tabular-nums" dir="ltr">
                    +{selectedPhoneCountry.dialCode}
                  </span>
                  <span aria-hidden="true" className="text-xs text-muted-foreground">⌄</span>
                </button>
              </div>
              <label className="sr-only" htmlFor="employee-profile-phone">رقم الهاتف</label>
              <input
                id="employee-profile-phone"
                className="input w-full min-w-0"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                maxLength={selectedPhoneDigitLimits.max}
                placeholder={
                  phoneCountry === "SY"
                    ? "9XXXXXXXX"
                    : selectedPhoneDigitLimits.min === selectedPhoneDigitLimits.max
                      ? `مثال: ${"X".repeat(selectedPhoneDigitLimits.max)}`
                      : "مثال للرقم المحلي"
                }
                value={phone}
                onChange={(event) => {
                  setPhone(
                    phoneDigits(event.target.value).slice(
                      0,
                      selectedPhoneDigitLimits.max,
                    ),
                  );
                  setPhoneError("");
                  setPhoneMessage("");
                }}
                disabled={loading || phoneSaving || profileStatus !== "active"}
                dir="ltr"
              />
            </div>
            <button
              type="submit"
              className="btn-primary w-full"
              disabled={loading || phoneSaving || profileStatus !== "active"}
            >
              {phoneSaving ? "جاري حفظ رقم الهاتف…" : "حفظ رقم الهاتف"}
            </button>
          </form>
          {phoneMessage && (
            <div role="status" className="mt-3 rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm text-primary">
              {phoneMessage}
            </div>
          )}
          {phoneError && (
            <div role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {phoneError}
            </div>
          )}
        </section>
        <section className="hud-card p-6">
          <div className="flex items-center gap-3 font-black">
            <span
              className="grid h-9 w-9 place-items-center rounded-lg bg-primary/10 text-primary"
              aria-hidden="true"
            >
              ⚿
            </span>
            <span>أمان الحساب</span>
          </div>
          <form onSubmit={password} className="mt-5 space-y-4">
            <div className="relative">
              <input
                className="input w-full pl-12"
                type={showPassword ? "text" : "password"}
                inputMode="text"
                autoComplete="new-password"
                minLength={EMPLOYEE_PASSWORD_MIN_LENGTH}
                placeholder="كلمة السر الجديدة — 4 حروف أو أكثر"
                value={newPassword}
                onChange={(e) =>
                  setNewPassword(e.target.value.replace(/[^A-Za-z0-9]/g, ""))
                }
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute left-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-secondary"
                aria-label={
                  showPassword ? "إخفاء كلمة السر" : "إظهار كلمة السر"
                }
              >
                {showPassword ? "إخفاء" : "إظهار"}
              </button>
            </div>
            <input
              className="input w-full"
              type={showPassword ? "text" : "password"}
              inputMode="text"
              autoComplete="new-password"
              minLength={EMPLOYEE_PASSWORD_MIN_LENGTH}
              placeholder="تأكيد كلمة السر — 4 حروف أو أكثر"
              value={confirm}
              onChange={(e) =>
                setConfirm(e.target.value.replace(/[^A-Za-z0-9]/g, ""))
              }
            />
            <button className="btn-primary w-full" disabled={saving}>
              {saving ? "جاري الحفظ…" : "حفظ كلمة السر"}
            </button>
          </form>
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground">
            <span aria-hidden="true">✓</span>
            <span>
              تُحفظ كلمة السر في الخادم باستخدام PBKDF2 ولا يتم تخزينها كنص
              مكشوف.
            </span>
          </div>
          {message && (
            <div className="mt-3 rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm text-primary">
              {message}
            </div>
          )}
          {error && (
            <div className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </div>
          )}
        </section>
      </div>
    </main>
      {countryPickerOpen &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center overscroll-none bg-black/50 p-4">
            <section
              ref={countryPickerPanelRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="employee-phone-country-dialog-title"
              className="flex max-h-[min(80dvh,36rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl"
              dir="rtl"
            >
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
                <h2 id="employee-phone-country-dialog-title" className="font-bold">
                  اختر الدولة ورمز الاتصال
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setCountryPickerOpen(false);
                    setCountrySearch("");
                  }}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-secondary"
                  aria-label="إغلاق قائمة الدول"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <div className="border-b border-border p-3">
                <input
                  type="search"
                  className="input w-full"
                  placeholder="ابحث عن دولة أو رمز الاتصال"
                  aria-label="البحث عن دولة"
                  value={countrySearch}
                  onChange={(event) => setCountrySearch(event.target.value)}
                  dir="rtl"
                />
              </div>
              <div
                id="employee-phone-country-options"
                role="listbox"
                aria-label="الدول ورموز الاتصال"
                className="min-h-0 flex-1 overscroll-contain overflow-y-auto p-2"
              >
                {filteredPhoneCountries.length > 0 ? (
                  filteredPhoneCountries.map((country) => (
                    <button
                      key={country.code}
                      type="button"
                      role="option"
                      aria-selected={country.code === phoneCountry}
                      className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-sm hover:bg-secondary focus-visible:bg-secondary"
                      onClick={() => {
                        setPhoneCountry(country.code);
                        setPhone((currentPhone) =>
                          phoneDigits(currentPhone).slice(
                            0,
                            phoneDigitLimits(country).max,
                          ),
                        );
                        setCountryPickerOpen(false);
                        setCountrySearch("");
                        setPhoneError("");
                        setPhoneMessage("");
                      }}
                      dir="ltr"
                    >
                      <CountryFlag countryCode={country.code} />
                      <span className="min-w-0 flex-1 truncate text-right" dir="rtl">
                        {country.name}
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums" dir="ltr">
                        +{country.dialCode}
                      </span>
                    </button>
                  ))
                ) : (
                  <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                    لا توجد دولة مطابقة للبحث.
                  </p>
                )}
              </div>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}
