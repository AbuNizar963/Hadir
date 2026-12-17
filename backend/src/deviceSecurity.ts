import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  type PublicKeyCredentialCreationOptionsJSON,
} from "@simplewebauthn/server";
export type DeviceSecurityEnv = {
  DB: D1Database;
  WEBAUTHN_RP_ID?: string;
  WEBAUTHN_ORIGIN?: string;
};
const RP_NAME = "HADIR · حاضر";
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
function rpId(env: DeviceSecurityEnv) {
  return String(env.WEBAUTHN_RP_ID || "abunizar963.github.io").trim();
}
function origin(env: DeviceSecurityEnv) {
  return String(env.WEBAUTHN_ORIGIN || `https://${rpId(env)}`)
    .trim()
    .replace(/\/$/, "");
}
export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
export function isDeviceAllowedForLogin(
  resetAt: string | null | undefined,
  allowedDeviceId: string | null | undefined,
  incomingDeviceId: string,
): boolean {
  const allowed = String(allowedDeviceId || "").trim();
  if (!resetAt) return !allowed;
  return !allowed || allowed === incomingDeviceId.trim();
}

export async function bindEmployeeDevice(
  env: DeviceSecurityEnv,
  employeeId: string,
  deviceId: string,
  deviceLabel: string,
  fingerprint: string,
): Promise<{ bound: boolean; firstBind: boolean }> {
  const cleanDeviceId = deviceId.trim(),
    cleanFingerprint = fingerprint.trim();
  if (!cleanDeviceId || !cleanFingerprint)
    return { bound: false, firstBind: false };
  const employee = await env.DB.prepare(
    `SELECT
       e.device_id AS deviceId,
       e.device_fingerprint AS deviceFingerprint,
       e.device_binding_reset_at AS resetAt,
       a.device_id AS allowedDeviceId
     FROM employees e
     LEFT JOIN device_rebind_authorizations a ON a.employee_id=e.id
     WHERE e.id=? LIMIT 1`,
  )
    .bind(employeeId)
    .first<{
      deviceId: string | null;
      deviceFingerprint: string | null;
      resetAt: string | null;
      allowedDeviceId: string | null;
    }>();
  if (!employee) throw new Error("الموظف غير موجود في D1.");
  if (
    !isDeviceAllowedForLogin(
      employee.resetAt,
      employee.allowedDeviceId,
      cleanDeviceId,
    )
  )
    return { bound: false, firstBind: false };
  const now = new Date().toISOString(),
    fingerprintHash = await sha256Hex(cleanFingerprint);
  // An administrative reset is authoritative. Even if an old binding survived
  // due to a stale deployment or partial database state, the next valid login is
  // explicitly authorized to replace it and the reset marker is consumed.
  if (employee.resetAt) {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE employees
         SET device_id=?, device_label=?, device_fingerprint=?,
             device_bound_at=?, device_last_seen_at=?,
             device_binding_reset_at=NULL
         WHERE id=? AND device_binding_reset_at=?
           AND (
             NOT EXISTS (
               SELECT 1 FROM device_rebind_authorizations
               WHERE employee_id=?
             )
             OR EXISTS (
               SELECT 1 FROM device_rebind_authorizations
               WHERE employee_id=? AND device_id=?
             )
           )`,
      ).bind(
        cleanDeviceId,
        deviceLabel.slice(0, 120),
        fingerprintHash,
        now,
        now,
        employeeId,
        employee.resetAt,
        employeeId,
        employeeId,
        cleanDeviceId,
      ),
      env.DB.prepare(
        `DELETE FROM device_rebind_authorizations
         WHERE employee_id=? AND device_id=?
           AND EXISTS (
             SELECT 1 FROM employees
             WHERE id=? AND device_id=? AND device_fingerprint=?
               AND device_binding_reset_at IS NULL
           )`,
      ).bind(
        employeeId,
        cleanDeviceId,
        employeeId,
        cleanDeviceId,
        fingerprintHash,
      ),
    ]);
    const check = await env.DB.prepare(
      `SELECT
       e.device_id AS deviceId,
       e.device_fingerprint AS deviceFingerprint,
       e.device_binding_reset_at AS resetAt,
       a.device_id AS allowedDeviceId
     FROM employees e
     LEFT JOIN device_rebind_authorizations a ON a.employee_id=e.id
     WHERE e.id=? LIMIT 1`,
    )
      .bind(employeeId)
      .first<any>();
    if (
      check?.deviceId === cleanDeviceId &&
      check?.deviceFingerprint === fingerprintHash &&
      !check?.resetAt &&
      !check?.allowedDeviceId
    )
      return { bound: true, firstBind: true };
    return { bound: false, firstBind: false };
  }
  const hasBinding = Boolean(
    employee.deviceId ||
      employee.deviceFingerprint ||
      employee.allowedDeviceId,
  );
  if (!hasBinding) {
    const write = await env.DB.prepare(
      `UPDATE employees
       SET device_id=?, device_label=?, device_fingerprint=?,
           device_bound_at=?, device_last_seen_at=?
       WHERE id=?
         AND (device_id IS NULL OR TRIM(device_id)='')
         AND (device_fingerprint IS NULL OR TRIM(device_fingerprint)='')
         AND device_binding_reset_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM device_rebind_authorizations
           WHERE employee_id=?
         )`,
    )
      .bind(
        cleanDeviceId,
        deviceLabel.slice(0, 120),
        fingerprintHash,
        now,
        now,
        employeeId,
        employeeId,
      )
      .run();
    const check = await env.DB.prepare(
      `SELECT
       e.device_id AS deviceId,
       e.device_fingerprint AS deviceFingerprint,
       e.device_binding_reset_at AS resetAt,
       a.device_id AS allowedDeviceId
     FROM employees e
     LEFT JOIN device_rebind_authorizations a ON a.employee_id=e.id
     WHERE e.id=? LIMIT 1`,
    )
      .bind(employeeId)
      .first<any>();
    if (
      check?.deviceId === cleanDeviceId &&
      check?.deviceFingerprint === fingerprintHash &&
      !check?.resetAt &&
      !check?.allowedDeviceId
    )
      return { bound: true, firstBind: true };
    if (Number((write as any)?.meta?.changes ?? 0) > 0)
      await env.DB.prepare(
        "UPDATE employees SET device_id=NULL, device_label=NULL, device_fingerprint=NULL, device_bound_at=NULL, device_last_seen_at=NULL WHERE id=? AND device_id=? AND device_fingerprint=?",
      )
        .bind(employeeId, cleanDeviceId, fingerprintHash)
        .run()
        .catch(() => undefined);
    return { bound: false, firstBind: false };
  }
  // The canonical login handler reserves device_id before this security
  // wrapper stores the stronger browser fingerprint. Complete that same-device
  // reservation instead of treating a new employee's first login as a rebind.
  // The conditional UPDATE prevents replacing an existing fingerprint or
  // completing a reservation after an administrative reset.
  if (
    employee.deviceId === cleanDeviceId &&
    !employee.deviceFingerprint &&
    !employee.resetAt &&
    !employee.allowedDeviceId
  ) {
    await env.DB.prepare(
      `UPDATE employees
       SET device_label=?, device_fingerprint=?,
           device_bound_at=COALESCE(device_bound_at,?),
           device_last_seen_at=?
       WHERE id=? AND device_id=?
         AND (device_fingerprint IS NULL OR TRIM(device_fingerprint)='')
         AND device_binding_reset_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM device_rebind_authorizations
           WHERE employee_id=?
         )`,
    )
      .bind(
        deviceLabel.slice(0, 120),
        fingerprintHash,
        now,
        now,
        employeeId,
        cleanDeviceId,
        employeeId,
      )
      .run();

    const completed = await env.DB.prepare(
      `SELECT
       e.device_id AS deviceId,
       e.device_fingerprint AS deviceFingerprint,
       e.device_binding_reset_at AS resetAt,
       a.device_id AS allowedDeviceId
     FROM employees e
     LEFT JOIN device_rebind_authorizations a ON a.employee_id=e.id
     WHERE e.id=? LIMIT 1`,
    )
      .bind(employeeId)
      .first<any>();

    if (
      completed?.deviceId === cleanDeviceId &&
      completed?.deviceFingerprint === fingerprintHash &&
      !completed?.resetAt &&
      !completed?.allowedDeviceId
    ) {
      return { bound: true, firstBind: true };
    }

    return { bound: false, firstBind: false };
  }

  const idMatches = Boolean(
      employee.deviceId && employee.deviceId === cleanDeviceId,
    ),
    fingerprintMatches = Boolean(
      employee.deviceFingerprint &&
        employee.deviceFingerprint === fingerprintHash,
    );
  if (!idMatches || !fingerprintMatches)
    return { bound: false, firstBind: false };
  await env.DB.prepare(
    "UPDATE employees SET device_last_seen_at=?, device_label=COALESCE(?,device_label) WHERE id=?",
  )
    .bind(now, deviceLabel.slice(0, 120), employeeId)
    .run();
  return { bound: true, firstBind: false };
}
export async function deviceStatus(env: DeviceSecurityEnv, employeeId: string) {
  const row = await env.DB.prepare(
    `SELECT
       e.device_id AS deviceId,
       e.device_label AS deviceLabel,
       e.device_bound_at AS deviceBoundAt,
       e.device_last_seen_at AS deviceLastSeenAt,
       e.device_binding_reset_at AS resetAt,
       a.device_id AS allowedDeviceId
     FROM employees e
     LEFT JOIN device_rebind_authorizations a ON a.employee_id=e.id
     WHERE e.id=? LIMIT 1`,
  )
    .bind(employeeId)
    .first<any>();
  const passkey = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM employee_passkeys WHERE employee_id=?",
  )
    .bind(employeeId)
    .first<{ count: number }>();
  return {
    bound: Boolean(
      row?.deviceId &&
        row?.deviceLabel &&
        !row?.resetAt &&
        !row?.allowedDeviceId,
    ),
    deviceLabel: row?.deviceLabel || null,
    deviceBoundAt: row?.deviceBoundAt || null,
    deviceLastSeenAt: row?.deviceLastSeenAt || null,
    resetPending: Boolean(row?.resetAt),
    passkeyCount: Number(passkey?.count || 0),
  };
}
async function saveChallenge(
  env: DeviceSecurityEnv,
  employeeId: string,
  kind: "registration" | "authentication",
  challenge: string,
) {
  const now = new Date();
  await env.DB.prepare(
    "DELETE FROM webauthn_challenges WHERE employee_id=? AND kind=?",
  )
    .bind(employeeId, kind)
    .run();
  await env.DB.prepare(
    "INSERT INTO webauthn_challenges(id,employee_id,kind,challenge,expires_at,created_at) VALUES(?,?,?,?,?,?)",
  )
    .bind(
      crypto.randomUUID(),
      employeeId,
      kind,
      challenge,
      new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString(),
      now.toISOString(),
    )
    .run();
}
async function takeChallenge(
  env: DeviceSecurityEnv,
  employeeId: string,
  kind: "registration" | "authentication",
) {
  const row = await env.DB.prepare(
    "SELECT id,challenge,expires_at AS expiresAt FROM webauthn_challenges WHERE employee_id=? AND kind=? ORDER BY created_at DESC LIMIT 1",
  )
    .bind(employeeId, kind)
    .first<{ id: string; challenge: string; expiresAt: string }>();
  if (!row || Date.parse(row.expiresAt) < Date.now()) return null;
  await env.DB.prepare("DELETE FROM webauthn_challenges WHERE id=?")
    .bind(row.id)
    .run();
  return row.challenge;
}
export async function registrationOptions(
  env: DeviceSecurityEnv,
  employeeId: string,
  jobNumber: string,
  name: string,
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const credentials = await env.DB.prepare(
    "SELECT credential_id AS id, transports FROM employee_passkeys WHERE employee_id=?",
  )
    .bind(employeeId)
    .all<any>();
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rpId(env),
    userName: jobNumber,
    userDisplayName: name,
    userID: new TextEncoder().encode(employeeId),
    attestationType: "none",
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
      authenticatorAttachment: "platform",
    },
    excludeCredentials: (credentials.results || []).map((row: any) => ({
      id: String(row.id),
      transports: row.transports ? JSON.parse(row.transports) : undefined,
    })),
    supportedAlgorithmIDs: [-7, -257],
  });
  await saveChallenge(env, employeeId, "registration", options.challenge);
  return options;
}
export async function verifyRegistration(
  env: DeviceSecurityEnv,
  employeeId: string,
  response: any,
) {
  const challenge = await takeChallenge(env, employeeId, "registration");
  if (!challenge)
    throw new Error("انتهت صلاحية عملية تسجيل مفتاح الجهاز. أعد المحاولة.");
  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: origin(env),
    expectedRPID: rpId(env),
  });
  if (!verification.verified || !verification.registrationInfo)
    throw new Error("تعذر التحقق من مفتاح الجهاز.");
  const { credential, credentialDeviceType, credentialBackedUp } =
    verification.registrationInfo;
  const transports = Array.isArray(response.response?.transports)
    ? JSON.stringify(response.response.transports)
    : null;
  await env.DB.prepare(
    "INSERT INTO employee_passkeys(id,employee_id,credential_id,public_key,counter,transports,device_type,backed_up,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      crypto.randomUUID(),
      employeeId,
      credential.id,
      credential.publicKey,
      credential.counter,
      transports,
      credentialDeviceType,
      credentialBackedUp ? 1 : 0,
      new Date().toISOString(),
    )
    .run();
  return { verified: true };
}
export async function clearEmployeeDevice(
  env: DeviceSecurityEnv,
  employeeId: string,
) {
  const resetAt = new Date().toISOString();
  await env.DB.prepare(
    "UPDATE employees SET device_id=NULL, device_label=NULL, device_fingerprint=NULL, device_bound_at=NULL, device_last_seen_at=NULL, device_binding_reset_at=? WHERE id=?",
  )
    .bind(resetAt, employeeId)
    .run();
  await env.DB.prepare(
    "DELETE FROM device_rebind_authorizations WHERE employee_id=?",
  )
    .bind(employeeId)
    .run();
  await env.DB.prepare("DELETE FROM employee_passkeys WHERE employee_id=?")
    .bind(employeeId)
    .run();
  await env.DB.prepare("DELETE FROM webauthn_challenges WHERE employee_id=?")
    .bind(employeeId)
    .run();
  await env.DB.prepare(
    "DELETE FROM auth_sessions WHERE user_id=? AND user_type='employee'",
  )
    .bind(employeeId)
    .run();
  const check = await env.DB.prepare(
    `SELECT
       e.device_id AS deviceId,
       e.device_fingerprint AS deviceFingerprint,
       e.device_binding_reset_at AS resetAt,
       a.device_id AS allowedDeviceId
     FROM employees e
     LEFT JOIN device_rebind_authorizations a ON a.employee_id=e.id
     WHERE e.id=? LIMIT 1`,
  )
    .bind(employeeId)
    .first<{
      deviceId: string | null;
      deviceFingerprint: string | null;
      resetAt: string | null;
      allowedDeviceId: string | null;
    }>();
  if (
    check?.deviceId ||
    check?.deviceFingerprint ||
    check?.allowedDeviceId ||
    !check?.resetAt
  )
    throw new Error("تعذر تأكيد إعادة ضبط جهاز الموظف في D1.");
  return { ok: true, resetAt: check.resetAt };
}
