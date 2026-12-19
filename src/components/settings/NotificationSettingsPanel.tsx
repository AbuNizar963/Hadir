import { useEffect, useState } from "react";
import { toast } from "@/components/system/ToastProvider";
import {
  getBackendNotificationSettings,
  saveBackendNotificationSettings,
  type BackendNotificationRule,
  type NotificationPreferenceRole,
} from "@/lib/backend";

const events: Array<{
  key: BackendNotificationRule["eventKey"];
  title: string;
  description: string;
}> = [
  {
    key: "shift_reminder",
    title: "اقتراب موعد الدوام",
    description: "تذكير الموظف قبل بداية المناوبة وفق جدول الدوام الفعلي.",
  },
  {
    key: "missing_checkout",
    title: "نسيان تسجيل الانصراف",
    description: "تنبيه الموظف والمسؤولين عند تجاوز نهاية المناوبة دون تسجيل انصراف.",
  },
  {
    key: "employee_absence",
    title: "غياب موظف",
    description: "إشعار المسؤولين بعد مهلة السماح إذا لم يظهر تسجيل حضور.",
  },
  {
    key: "attendance_anomaly",
    title: "تسجيل حضور غير طبيعي",
    description: "إشعار المسؤولين عند تسجيل حالة غير طبيعية جديدة في النظام.",
  },
  {
    key: "correction_request",
    title: "طلبات الموظفين ومراجعة الحضور",
    description: "إشعار المسؤولين عند وصول طلب إجازة أو استئذان أو انصراف. طلب تصحيح وقت حضور مستقل يحتاج إلى نموذج خاص غير موجود حالياً.",
  },
  {
    key: "request_decision",
    title: "الموافقة أو الرفض",
    description: "إبلاغ الموظف بنتيجة الطلب بعد اتخاذ القرار.",
  },
  {
    key: "roster_approval_late",
    title: "تأخر اعتماد جدول المناوبات",
    description: "تنبيه المسؤولين إذا بقي جدول الشهر بانتظار الاعتماد بعد الموعد المحدد.",
  },
];

const roles: Array<{ value: NotificationPreferenceRole; label: string }> = [
  { value: "employee", label: "الموظف" },
  { value: "manager", label: "المدير" },
  { value: "supervisor", label: "المشرف" },
  { value: "owner", label: "المالك" },
];

function updateRule(
  rules: BackendNotificationRule[],
  eventKey: BackendNotificationRule["eventKey"],
  patch: Partial<BackendNotificationRule>,
) {
  return rules.map((rule) =>
    rule.eventKey === eventKey ? { ...rule, ...patch } : rule,
  );
}

export default function NotificationSettingsPanel() {
  const [rules, setRules] = useState<BackendNotificationRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    getBackendNotificationSettings()
      .then((result) => {
        if (alive) setRules(Array.isArray(result.rules) ? result.rules : []);
      })
      .catch((cause) => {
        if (alive)
          setError(
            cause instanceof Error
              ? cause.message
              : "تعذر تحميل إعدادات التنبيهات.",
          );
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const changeRule = (
    eventKey: BackendNotificationRule["eventKey"],
    patch: Partial<BackendNotificationRule>,
  ) => setRules((current) => updateRule(current, eventKey, patch));

  const save = async () => {
    if (saving || loading) return;
    if (rules.length !== events.length) {
      toast.error("لم تكتمل إعدادات الأحداث السبعة.");
      return;
    }
    if (rules.some((rule) => rule.enabled && rule.recipients.length === 0)) {
      toast.warning("حدد مستلماً واحداً على الأقل لكل تنبيه مفعّل.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await saveBackendNotificationSettings(rules);
      setRules(result.rules);
      toast.success("تم حفظ إعدادات التنبيهات بنجاح.");
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "تعذر حفظ إعدادات التنبيهات.";
      setError(message);
      toast.error("تعذر حفظ إعدادات التنبيهات", message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-border/70 bg-muted/20 p-5 text-sm text-muted-foreground" role="status">
        جارٍ تحميل إعدادات التنبيهات…
      </div>
    );
  }

  return (
    <div className="space-y-5" dir="rtl">
      <div className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-4 text-sm leading-7 text-muted-foreground">
        تظهر الإشعارات داخل مركز حاضر، وتُرسل إلى الهاتف عند توفر اشتراك إشعارات صالح. لا يؤدي إيقاف حدث إلى حذف الإشعارات السابقة.
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
          {error}
        </div>
      )}

      <div className="space-y-3">
        {events.map((event, index) => {
          const rule = rules.find((item) => item.eventKey === event.key);
          if (!rule) return null;
          return (
            <section
              key={event.key}
              className="min-w-0 overflow-hidden rounded-2xl border border-border/70 bg-card"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 px-4 py-4 sm:px-5">
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-black tracking-wide text-primary mono">
                    EVENT {String(index + 1).padStart(2, "0")}
                  </div>
                  <h3 className="mt-1 text-sm font-black text-foreground">
                    {event.title}
                  </h3>
                  <p className="mt-1 text-xs leading-6 text-muted-foreground">
                    {event.description}
                  </p>
                </div>
                <label className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-border/70 px-3 text-xs font-bold">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={rule.enabled}
                    onChange={(change) =>
                      changeRule(event.key, { enabled: change.target.checked })
                    }
                  />
                  {rule.enabled ? "مفعّل" : "متوقف"}
                </label>
              </div>

              <div className="grid min-w-0 gap-4 p-4 sm:grid-cols-2 sm:p-5">
                <fieldset className="min-w-0">
                  <legend className="mb-2 text-xs font-bold text-foreground">
                    المستلمون
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {roles.map((role) => {
                      const checked = rule.recipients.includes(role.value);
                      return (
                        <label
                          key={role.value}
                          className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border px-3 text-xs transition-colors ${checked ? "border-primary/40 bg-primary/10 text-primary" : "border-border/70 text-muted-foreground"}`}
                        >
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 accent-primary"
                            checked={checked}
                            onChange={(change) => {
                              const recipients = change.target.checked
                                ? [...rule.recipients, role.value]
                                : rule.recipients.filter(
                                    (value) => value !== role.value,
                                  );
                              changeRule(event.key, { recipients });
                            }}
                          />
                          {role.label}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  {event.key === "shift_reminder" && (
                    <label className="min-w-0 text-xs font-bold">
                      التذكير قبل الدوام (دقيقة)
                      <input
                        type="number"
                        min={0}
                        max={1440}
                        step={5}
                        className="input mt-2 w-full"
                        value={rule.leadMinutes}
                        onChange={(change) =>
                          changeRule(event.key, {
                            leadMinutes: Number(change.target.value),
                          })
                        }
                      />
                    </label>
                  )}
                  {(event.key === "missing_checkout" ||
                    event.key === "employee_absence") && (
                    <label className="min-w-0 text-xs font-bold">
                      مهلة السماح بعد الدوام (دقيقة)
                      <input
                        type="number"
                        min={0}
                        max={1440}
                        step={5}
                        className="input mt-2 w-full"
                        value={rule.graceMinutes}
                        onChange={(change) =>
                          changeRule(event.key, {
                            graceMinutes: Number(change.target.value),
                          })
                        }
                      />
                    </label>
                  )}
                  {event.key === "roster_approval_late" && (
                    <label className="min-w-0 text-xs font-bold">
                      موعد الاعتماد في اليوم السابق
                      <input
                        type="time"
                        className="input mt-2 w-full"
                        value={rule.deadlineTime}
                        onChange={(change) =>
                          changeRule(event.key, {
                            deadlineTime: change.target.value,
                          })
                        }
                      />
                    </label>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
        <p className="text-xs leading-6 text-muted-foreground">
          تُحفظ التعديلات في قاعدة البيانات وتُسجل في سجل تدقيق الإعدادات.
        </p>
        <button
          type="button"
          className="btn-primary min-h-11 min-w-36"
          onClick={() => void save()}
          disabled={saving || rules.length !== events.length}
        >
          {saving ? "جارٍ الحفظ…" : "حفظ إعدادات التنبيهات"}
        </button>
      </div>
    </div>
  );
}
