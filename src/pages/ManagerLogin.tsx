import { getBackendApiUrl } from "@/lib/apiUrl";
import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Brand from "@/components/Brand";
import { loginManager } from "@/lib/auth";
import {
  backendEnabled,
  backendLogin,
  getBackendEmployees,
} from "@/lib/backend";
import { hydrateLocalData } from "@/lib/cloudDataSync";
import { setManagerSession, setSession } from "@/lib/storage";
import { setD1View } from "@/lib/d1View";

const API_URL = getBackendApiUrl();

export default function ManagerLogin() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [employeeAccessBlocked, setEmployeeAccessBlocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [ownerUsername, setOwnerUsername] = useState("");
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading) return;
    setError(null);
    setEmployeeAccessBlocked(false);
    setLoading(true);
    try {
      if (backendEnabled) {
        setSession(null);
        setManagerSession(null);
        const user = await backendLogin(username, password);
        setManagerSession({
          loginAt: new Date().toISOString(),
          name: user.name,
          role: user.role,
          jobNumber: user.username,
          accountId: user.id,
        });
        try {
          const employees = await getBackendEmployees();
          // Login hydration is read-only: never write every employee back to D1.
          setD1View({ employees });
          await hydrateLocalData();
        } catch {
          console.warn("Manager login succeeded, but initial cloud hydration was deferred.");
        }
        navigate("/manager", { replace: true });
        return;
      }
      const result = loginManager(password, username);
      if (!result.success) {
        setError(result.reason || "اسم المستخدم أو كلمة المرور غير صحيحة");
        return;
      }
      navigate("/manager", { replace: true });
    } catch (e) {
      const message = e instanceof Error ? e.message : "تعذر الاتصال بالخادم";
      const employeeAttempt =
        message.includes("هذا الحساب مرتبط بجهاز آخر") ||
        message.includes("تعذر الحصول على معرف الجهاز") ||
        message.includes("هذا الحساب موظف وليس حساب إدارة");
      if (employeeAttempt) {
        setEmployeeAccessBlocked(true);
        setError(null);
      } else setError(message);
    } finally {
      setLoading(false);
    }
  };
  const recoverOwner = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (recoveryLoading) return;
    setRecoveryError(null);
    setRecoveryMessage(null);
    setRecoveryLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/auth/recover-owner`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          recoveryCode,
          newPassword,
          ownerName,
          ownerUsername,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail =
          typeof data.detail === "string" ? ` — ${data.detail}` : "";
        throw new Error(
          (data.error || "تعذر إعادة تعيين كلمة المرور") + detail,
        );
      }
      setRecoveryMessage(
        data.message ||
          `تم تغيير كلمة مرور المالك. اسم المستخدم: ${data.username}. يمكنك تسجيل الدخول الآن.`,
      );
      setRecoveryCode("");
      setNewPassword("");
    } catch (e) {
      setRecoveryError(
        e instanceof Error ? e.message : "تعذر الاتصال بخادم الاستعادة",
      );
    } finally {
      setRecoveryLoading(false);
    }
  };
  return (
    <div className="min-h-screen flex flex-col">
      <header className="p-5">
        <Brand />
      </header>
      <main className="flex-1 grid place-items-center px-5 pb-10">
        <div className="w-full max-w-md hud-card p-7">
          <div className="text-xs mono text-muted-foreground">
            MANAGER · لوحة التحكم
          </div>
          <h1 className="text-2xl font-extrabold mt-1">دخول الإدارة</h1>
          <p className="text-sm text-muted-foreground mt-1">
            الحسابات الإدارية التي تم تفعيلها فقط يمكنها الدخول إلى لوحة التحكم.
          </p>
          {employeeAccessBlocked ? (
            <div
              className="mt-6 rounded-2xl border border-primary/30 bg-primary/10 p-4"
              role="alert"
            >
              <div className="flex items-start gap-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-xl">
                  🔒
                </div>
                <div>
                  <h2 className="font-black">هذه الواجهة مخصصة للإدارة</h2>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">
                    يبدو أن بيانات الدخول تخص حساب موظف. لا يمكن استخدام حساب
                    الموظف للدخول إلى لوحة الإدارة، ولن يتم تغيير ارتباط جهاز
                    الموظف.
                  </p>
                </div>
              </div>
              <Link
                to="/login"
                className="btn-primary mt-4 block w-full py-3 text-center"
              >
                الانتقال إلى واجهة دخول الموظفين
              </Link>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-6 space-y-4">
              <div>
                <label
                  className="block text-sm font-semibold mb-1.5"
                  htmlFor="manager-username"
                >
                  اسم المستخدم
                </label>
                <input
                  id="manager-username"
                  type="text"
                  autoComplete="username"
                  className="input w-full"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="أدخل اسم المستخدم"
                  required
                />
              </div>
              <div>
                <label
                  className="block text-sm font-semibold mb-1.5"
                  htmlFor="manager-password"
                >
                  كلمة المرور
                </label>
                <input
                  id="manager-password"
                  type="password"
                  inputMode="text"
                  autoComplete="current-password"
                  className="input w-full"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="أدخل كلمة المرور"
                  required
                />
              </div>
              {error && (
                <div
                  className="rounded-xl border border-destructive/40 bg-destructive/10 text-destructive-foreground p-3 text-sm"
                  role="alert"
                >
                  {error}
                </div>
              )}
              <button
                type="submit"
                className="btn-primary w-full py-3"
                disabled={loading}
              >
                {loading ? "جارٍ التحقق..." : "دخول الإدارة"}
              </button>
            </form>
          )}
          <div className="mt-5 border-t pt-5">
            <button
              type="button"
              className="w-full text-sm text-primary hover:underline"
              onClick={() => {
                setRecoveryOpen((v) => !v);
                setRecoveryError(null);
                setRecoveryMessage(null);
              }}
            >
              {recoveryOpen
                ? "إغلاق استعادة حساب المالك"
                : "نسيت كلمة مرور المالك؟"}
            </button>
            {recoveryOpen && (
              <form onSubmit={recoverOwner} className="mt-4 space-y-3">
                <p className="text-xs text-muted-foreground">
                  إذا لم يكن حساب المالك قد أُنشئ بعد، استخدم هذا المسار لإنشائه
                  لأول مرة. العملية محمية برمز الاستعادة السري وتُستهلك مرة
                  واحدة فقط.
                </p>
                <div>
                  <label
                    className="block text-sm font-semibold mb-1.5"
                    htmlFor="owner-recovery-code"
                  >
                    رمز الاستعادة
                  </label>
                  <input
                    id="owner-recovery-code"
                    type="password"
                    inputMode="text"
                    autoComplete="off"
                    className="input w-full"
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label
                    className="block text-sm font-semibold mb-1.5"
                    htmlFor="owner-name"
                  >
                    اسم المالك
                  </label>
                  <input
                    id="owner-name"
                    type="text"
                    autoComplete="name"
                    className="input w-full"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="اسم المالك"
                  />
                </div>
                <div>
                  <label
                    className="block text-sm font-semibold mb-1.5"
                    htmlFor="owner-username"
                  >
                    اسم مستخدم المالك
                  </label>
                  <input
                    id="owner-username"
                    type="text"
                    autoComplete="username"
                    className="input w-full"
                    value={ownerUsername}
                    onChange={(e) => setOwnerUsername(e.target.value)}
                    placeholder="مثال: owner"
                  />
                </div>
                <div>
                  <label
                    className="block text-sm font-semibold mb-1.5"
                    htmlFor="owner-new-password"
                  >
                    كلمة المرور الجديدة
                  </label>
                  <input
                    id="owner-new-password"
                    type="password"
                    inputMode="text"
                    autoComplete="new-password"
                    minLength={12}
                    className="input w-full"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="12 حرفًا على الأقل"
                    required
                  />
                </div>
                {recoveryError && (
                  <div
                    className="rounded-xl border border-destructive/40 bg-destructive/10 text-destructive-foreground p-3 text-sm break-words"
                    role="alert"
                  >
                    {recoveryError}
                  </div>
                )}
                {recoveryMessage && (
                  <div
                    className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm"
                    role="status"
                  >
                    {recoveryMessage}
                  </div>
                )}
                <button
                  type="submit"
                  className="btn-primary w-full py-3"
                  disabled={recoveryLoading}
                >
                  {recoveryLoading
                    ? "جاري الاستعادة..."
                    : "إنشاء/إعادة تعيين حساب المالك"}
                </button>
              </form>
            )}
          </div>
          <div className="mt-5 text-xs text-center flex justify-between items-center gap-4">
            <Link
              to="/"
              className="text-muted-foreground hover:text-foreground"
            >
              ← العودة للرئيسية
            </Link>
            <Link to="/login" className="text-primary hover:underline">
              دخول الموظفين
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
