import { getBackendApiUrl } from "@/lib/apiUrl";
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { currentSession } from "@/lib/auth";
import { getBackendEmployeeProfile } from "@/lib/backend";
import { compressProfileImageDataUrl } from "@/lib/imageCompression";

const API_URL = getBackendApiUrl();
const deviceId = () => localStorage.getItem("hadir.device.id") || "";
type PhoneCountry = { code: string; name: string; dialCode: string; flag: string };
const PHONE_COUNTRIES: PhoneCountry[] = [
  { code: "SY", name: "سوريا", dialCode: "963", flag: "🇸🇾" },
  { code: "IQ", name: "العراق", dialCode: "964", flag: "🇮🇶" },
  { code: "TR", name: "تركيا", dialCode: "90", flag: "🇹🇷" },
  { code: "LB", name: "لبنان", dialCode: "961", flag: "🇱🇧" },
  { code: "JO", name: "الأردن", dialCode: "962", flag: "🇯🇴" },
  { code: "PS", name: "فلسطين", dialCode: "970", flag: "🇵🇸" },
  { code: "SA", name: "السعودية", dialCode: "966", flag: "🇸🇦" },
  { code: "AE", name: "الإمارات", dialCode: "971", flag: "🇦🇪" },
  { code: "KW", name: "الكويت", dialCode: "965", flag: "🇰🇼" },
  { code: "QA", name: "قطر", dialCode: "974", flag: "🇶🇦" },
  { code: "BH", name: "البحرين", dialCode: "973", flag: "🇧🇭" },
  { code: "OM", name: "عُمان", dialCode: "968", flag: "🇴🇲" },
  { code: "YE", name: "اليمن", dialCode: "967", flag: "🇾🇪" },
  { code: "EG", name: "مصر", dialCode: "20", flag: "🇪🇬" },
  { code: "LY", name: "ليبيا", dialCode: "218", flag: "🇱🇾" },
  { code: "TN", name: "تونس", dialCode: "216", flag: "🇹🇳" },
  { code: "DZ", name: "الجزائر", dialCode: "213", flag: "🇩🇿" },
  { code: "MA", name: "المغرب", dialCode: "212", flag: "🇲🇦" },
  { code: "SD", name: "السودان", dialCode: "249", flag: "🇸🇩" },
  { code: "MR", name: "موريتانيا", dialCode: "222", flag: "🇲🇷" },
  { code: "US", name: "الولايات المتحدة", dialCode: "1", flag: "🇺🇸" },
  { code: "CA", name: "كندا", dialCode: "1", flag: "🇨🇦" },
  { code: "GB", name: "المملكة المتحدة", dialCode: "44", flag: "🇬🇧" },
  { code: "DE", name: "ألمانيا", dialCode: "49", flag: "🇩🇪" },
  { code: "FR", name: "فرنسا", dialCode: "33", flag: "🇫🇷" },
  { code: "NL", name: "هولندا", dialCode: "31", flag: "🇳🇱" },
  { code: "BE", name: "بلجيكا", dialCode: "32", flag: "🇧🇪" },
  { code: "SE", name: "السويد", dialCode: "46", flag: "🇸🇪" },
  { code: "NO", name: "النرويج", dialCode: "47", flag: "🇳🇴" },
  { code: "DK", name: "الدنمارك", dialCode: "45", flag: "🇩🇰" },
  { code: "FI", name: "فنلندا", dialCode: "358", flag: "🇫🇮" },
  { code: "CH", name: "سويسرا", dialCode: "41", flag: "🇨🇭" },
  { code: "AT", name: "النمسا", dialCode: "43", flag: "🇦🇹" },
  { code: "IT", name: "إيطاليا", dialCode: "39", flag: "🇮🇹" },
  { code: "ES", name: "إسبانيا", dialCode: "34", flag: "🇪🇸" },
  { code: "GR", name: "اليونان", dialCode: "30", flag: "🇬🇷" },
  { code: "CY", name: "قبرص", dialCode: "357", flag: "🇨🇾" },
  { code: "RU", name: "روسيا", dialCode: "7", flag: "🇷🇺" },
  { code: "UA", name: "أوكرانيا", dialCode: "380", flag: "🇺🇦" },
  { code: "GE", name: "جورجيا", dialCode: "995", flag: "🇬🇪" },
  { code: "AZ", name: "أذربيجان", dialCode: "994", flag: "🇦🇿" },
  { code: "IR", name: "إيران", dialCode: "98", flag: "🇮🇷" },
  { code: "PK", name: "باكستان", dialCode: "92", flag: "🇵🇰" },
  { code: "IN", name: "الهند", dialCode: "91", flag: "🇮🇳" },
  { code: "BD", name: "بنغلاديش", dialCode: "880", flag: "🇧🇩" },
  { code: "ID", name: "إندونيسيا", dialCode: "62", flag: "🇮🇩" },
  { code: "MY", name: "ماليزيا", dialCode: "60", flag: "🇲🇾" },
  { code: "CN", name: "الصين", dialCode: "86", flag: "🇨🇳" },
  { code: "JP", name: "اليابان", dialCode: "81", flag: "🇯🇵" },
  { code: "KR", name: "كوريا الجنوبية", dialCode: "82", flag: "🇰🇷" },
  { code: "AU", name: "أستراليا", dialCode: "61", flag: "🇦🇺" },
  { code: "NZ", name: "نيوزيلندا", dialCode: "64", flag: "🇳🇿" },
  { code: "ZA", name: "جنوب أفريقيا", dialCode: "27", flag: "🇿🇦" },
  { code: "NG", name: "نيجيريا", dialCode: "234", flag: "🇳🇬" },
  { code: "KE", name: "كينيا", dialCode: "254", flag: "🇰🇪" },
  { code: "BR", name: "البرازيل", dialCode: "55", flag: "🇧🇷" },
  { code: "MX", name: "المكسيك", dialCode: "52", flag: "🇲🇽" },
];
function phoneDigits(value: string) {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
  }).replace(/\D/g, "");
}
function countryForPhone(value: string) {
  const digits = phoneDigits(value.trim().replace(/^\+/, ""));
  return [...PHONE_COUNTRIES]
    .filter((country) => digits.startsWith(country.dialCode))
    .sort((a, b) => b.dialCode.length - a.dialCode.length)[0];
}

const EMPLOYEE_PASSWORD_MIN_LENGTH = 4;
const EMPLOYEE_PASSWORD_PATTERN = /^[A-Za-z0-9]+$/;
function isValidEmployeePassword(password: string) {
  return (
    password.length >= EMPLOYEE_PASSWORD_MIN_LENGTH &&
    EMPLOYEE_PASSWORD_PATTERN.test(password)
  );
}

function normalizePhoneNumber(value: string) {
  return value.trim().replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
  });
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
  const [name, setName] = useState(session?.name || "");
  const [jobNumber, setJobNumber] = useState(session?.jobNumber || "");
  const [phone, setPhone] = useState("");
  const [phoneCountry, setPhoneCountry] = useState("SY");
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
      const detectedCountry = savedPhone.startsWith("+") ? countryForPhone(savedPhone) : undefined;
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
    setPhoneError("");
    setPhoneMessage("");

    const selectedCountry = PHONE_COUNTRIES.find((country) => country.code === phoneCountry);
    const localDigits = phoneDigits(phone).replace(/^0+/, "");
    const normalizedPhone = selectedCountry ? "+" + selectedCountry.dialCode + localDigits : "";
    const totalDigits = phoneDigits(normalizedPhone);
    if (!selectedCountry || localDigits.length < 6 || totalDigits.length < 7 || totalDigits.length > 15) {
      setPhoneError("أدخل رقمًا محليًا صحيحًا بعد اختيار الدولة.");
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
        "كلمة السر يجب أن تتكون من 4 محارف أو أكثر، باستخدام الأحرف الإنجليزية والأرقام.",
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
                  ? "جاري التحميل…"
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
                {lastSync || (loading ? "جاري التحميل…" : "فشلت المزامنة")}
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
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] gap-2">
              <label className="sr-only" htmlFor="employee-profile-phone-country">الدولة</label>
              <select
                id="employee-profile-phone-country"
                className="input min-w-0 w-full"
                value={phoneCountry}
                onChange={(event) => {
                  setPhoneCountry(event.target.value);
                  setPhoneError("");
                  setPhoneMessage("");
                }}
                disabled={loading || phoneSaving || profileStatus !== "active"}
                aria-label="اختر دولة رقم الهاتف"
              >
                {PHONE_COUNTRIES.map((country) => (
                  <option key={country.code} value={country.code}>
                    {country.flag} {country.name} (+{country.dialCode})
                  </option>
                ))}
              </select>
              <label className="sr-only" htmlFor="employee-profile-phone">رقم الهاتف</label>
              <input
                id="employee-profile-phone"
                className="input w-full min-w-0"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                maxLength={18}
                placeholder="رقم الهاتف المحلي"
                value={phone}
                onChange={(event) => {
                  setPhone(event.target.value);
                  setPhoneError("");
                  setPhoneMessage("");
                }}
                disabled={loading || phoneSaving || profileStatus !== "active"}
                dir="ltr"
              />
            </div>
            <p className="text-xs text-muted-foreground" dir="rtl">
              سيتم حفظ الرقم بالصيغة الدولية: +{PHONE_COUNTRIES.find((country) => country.code === phoneCountry)?.dialCode || "963"} ثم رقمك المحلي.
            </p>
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
                placeholder="كلمة السر الجديدة — 4 محارف أو أكثر"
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
              placeholder="تأكيد كلمة السر — 4 محارف أو أكثر"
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
  );
}
