import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { employeeAvatarUrl } from "@/lib/avatarUrl";
import { getBackendCompanyLogoUrl } from "@/lib/backend";
import "./EmployeeDigitalCard.css";

type Props = {
  employeeId?: string | null;
  name?: string;
  jobNumber?: string;
  jobRole?: string | null;
  specialties?: string[] | null;
  scheduleType?: string | null;
  locationName?: string | null;
  organizationName?: string | null;
  branchName?: string | null;
  departmentName?: string | null;
  avatar?: string | null;
};

export default function EmployeeDigitalCard({
  employeeId: employeeIdProp,
  name = "الموظف",
  jobNumber = "—",
  jobRole,
  specialties,
  scheduleType,
  locationName,
  organizationName,
  branchName,
  departmentName,
  avatar,
}: Props) {
  const [companyLogoUnavailable, setCompanyLogoUnavailable] = useState(false);
  const employeeId = String(employeeIdProp || "").trim();
  const avatarSrc = employeeAvatarUrl(avatar, employeeId);
  const companyLogoUrl = getBackendCompanyLogoUrl();
  const institution = String(organizationName || "").trim() || "الجهة غير مسجلة";
  const rankLabel = String(jobRole || "").trim() || "غير محدد";
  const specialtyLabel = Array.isArray(specialties)
    ? specialties
        .map((value) => String(value || "").trim())
        .filter(
          (value) => Boolean(value) && value.toLocaleLowerCase() !== "general",
        )
        .join("، ") || "غير محدد"
    : "غير محدد";
  const scheduleKind = String(scheduleType || "").trim().toUpperCase();
  const workTypeLabel = scheduleKind === "ROTATION"
    ? "تناوبي"
    : scheduleKind === "ADMIN"
      ? "إداري"
      : "غير محدد";
  const locationLabel = String(locationName || "").trim() || "غير محدد";
  const employeeUnit = [branchName, departmentName]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .join(" · ");
  const basePath = String(import.meta.env.BASE_URL || "/").replace(/\/$/, "");
  const verifyUrl = employeeId
    ? `${window.location.origin}${basePath}/employee/verify/${encodeURIComponent(employeeId)}`
    : "";

  return (
    <section className="employee-digital-card hud-card p-5 sm:p-6" aria-label="بطاقة تعريف الموظف">
      <header className="employee-digital-card__screen-heading">
        <div>
          <div className="text-xs text-muted-foreground">هوية الموظف</div>
          <h2 className="mt-1 text-xl font-black">بطاقة تعريف الموظف</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            بطاقة عمودية جاهزة للطباعة والحمل.
          </p>
        </div>
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary" aria-hidden="true">
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="3" width="16" height="18" rx="2.5" />
            <path d="M9 3v-1h6v1M8 9h8M8 13h5" />
            <circle cx="12" cy="17" r="1.2" />
          </svg>
        </span>
      </header>

      <div className="employee-digital-card__preview">
        <article className="employee-digital-card__print-area" aria-label={`بطاقة الموظف ${name}`}>
          <div className="employee-digital-card__badge">
            <span className="employee-digital-card__lanyard-hole" aria-hidden="true" />

            <header className="employee-digital-card__brand">
              <span className="employee-digital-card__brand-mark">
                {!companyLogoUnavailable ? (
                  <img
                    src={companyLogoUrl}
                    alt=""
                    aria-hidden="true"
                    onError={() => setCompanyLogoUnavailable(true)}
                  />
                ) : (
                  <span className="employee-digital-card__brand-fallback" aria-hidden="true">ح</span>
                )}
              </span>
              <div className="employee-digital-card__brand-copy">
                <strong>{institution}</strong>
                <span>HADIR · بطاقة موظف</span>
              </div>
            </header>

            <div className="employee-digital-card__portrait">
              {avatarSrc ? (
                <img src={avatarSrc} alt={name} />
              ) : (
                <span aria-hidden="true">{String(name || "م").trim().charAt(0) || "م"}</span>
              )}
            </div>

            <div className="employee-digital-card__identity">
              <h3>{name || "الموظف"}</h3>
              <p>{employeeUnit || "موظف"}</p>
            </div>

            <div className="employee-digital-card__details" aria-label="تفاصيل العمل">
              <div className="employee-digital-card__detail employee-digital-card__detail--rank">
                <span>الرتبة</span>
                <strong title={rankLabel}>{rankLabel}</strong>
              </div>
              <div className="employee-digital-card__detail employee-digital-card__detail--specialty">
                <span>الاختصاص</span>
                <strong title={specialtyLabel}>{specialtyLabel}</strong>
              </div>
              <div className="employee-digital-card__detail">
                <span>نوع العمل</span>
                <strong>{workTypeLabel}</strong>
              </div>
              <div className="employee-digital-card__detail">
                <span>الموقع</span>
                <strong title={locationLabel}>{locationLabel}</strong>
              </div>
            </div>

            <div className="employee-digital-card__number">
              <span>الرقم الوظيفي</span>
              <strong dir="ltr">{jobNumber || "—"}</strong>
            </div>

            <div className="employee-digital-card__qr-block">
              {verifyUrl ? (
                <QRCodeSVG
                  value={verifyUrl}
                  size={96}
                  level="M"
                  includeMargin
                  className="employee-digital-card__qr"
                  aria-label="رمز التحقق من بطاقة الموظف"
                />
              ) : (
                <span className="employee-digital-card__qr-unavailable">رمز التحقق غير متاح</span>
              )}
              <span>امسح الرمز للتحقق من الهوية</span>
            </div>
          </div>
        </article>
      </div>

      <button
        type="button"
        onClick={() => window.print()}
        className="btn-primary employee-digital-card__print-button mt-5 w-full"
      >
        طباعة البطاقة
      </button>
    </section>
  );
}
