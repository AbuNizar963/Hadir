import { administratorCanAccessEmployee } from "./organizational-scope";
import { requestWithBodyLimit } from "./request-body-limit.js";
type Role = "owner" | "manager" | "supervisor" | "staff";
type Actor = { id: string; username?: string; name: string; role: Role };
export type ProfileImageEnv = { DB: D1Database; PROFILE_IMAGES?: R2Bucket };
type Env = ProfileImageEnv;

const MAX_PROFILE_IMAGE_BYTES = 100 * 1024;
const MAX_PROFILE_IMAGE_REQUEST_BYTES = 128 * 1024;
const IMAGE_CONTENT_TYPE = "image/webp";
const PROFILE_IMAGE_CLEANUP_LEASE_MS = 10 * 60 * 1000;
const PROFILE_IMAGE_CLEANUP_MAX_ATTEMPTS = 8;
const PROFILE_IMAGE_CLEANUP_MAX_BACKOFF_MS = 60 * 60 * 1000;
const PROFILE_IMAGE_UPLOAD_CLEANUP_DELAY_MS = 10 * 60 * 1000;

function json(data: unknown, status: number, origin: string): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-headers":
        "content-type, authorization, x-device-id",
      "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
      "cache-control": "no-store",
    },
  });
}

async function canAccess(
  env: Env,
  actor: Actor,
  employeeId: string,
): Promise<boolean> {
  if (actor.role === "owner") return true;
  if (actor.role === "staff" || actor.role === "supervisor") {
    return actor.id === employeeId;
  }
  if (actor.role === "manager") {
    return administratorCanAccessEmployee(env.DB, actor, employeeId);
  }
  return false;
}

async function canWrite(
  env: Env,
  actor: Actor,
  employeeId: string,
): Promise<boolean> {
  if (actor.role === "owner") return true;
  if (actor.role === "staff" || actor.role === "supervisor")
    return actor.id === employeeId;
  if (actor.role === "manager")
    return administratorCanAccessEmployee(env.DB, actor, employeeId);
  return false;
}

function keyFor(employeeId: string): string {
  return `employees/${encodeURIComponent(employeeId)}/avatar-${crypto.randomUUID()}.webp`;
}

export function isProfileImageKeyForEmployee(
  employeeId: string,
  storedKey: string,
): boolean {
  const legacyKey = `employees/${employeeId}/avatar.webp`;
  const encodedEmployeeId = encodeURIComponent(employeeId);
  const encodedLegacyKey = `employees/${encodedEmployeeId}/avatar.webp`;
  const versionedPrefix = `employees/${encodedEmployeeId}/avatar-`;
  if (storedKey === legacyKey || storedKey === encodedLegacyKey) {
    return true;
  }
  if (!storedKey.startsWith(versionedPrefix) || !storedKey.endsWith(".webp")) {
    return false;
  }

  const version = storedKey.slice(
    versionedPrefix.length,
    -".webp".length,
  );
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    version,
  );
}

export function hasValidWebpContainer(payload: ArrayBuffer): boolean {
  const bytes = new Uint8Array(payload);
  if (bytes.byteLength < 20) return false;

  const hasSignature = (start: number, expected: string) =>
    expected.split("").every((character, index) =>
      bytes[start + index] === character.charCodeAt(0),
    );

  if (!hasSignature(0, "RIFF") || !hasSignature(8, "WEBP")) {
    return false;
  }

  const view = new DataView(payload);
  if (view.getUint32(4, true) !== bytes.byteLength - 8) {
    return false;
  }

  const firstChunk = String.fromCharCode(...bytes.subarray(12, 16));
  const minimumChunkSizes: Record<string, number> = {
    "VP8 ": 10,
    VP8L: 5,
    VP8X: 10,
  };
  const minimumChunkSize = minimumChunkSizes[firstChunk];
  if (!minimumChunkSize) return false;

  const firstChunkSize = view.getUint32(16, true);
  const paddedChunkSize = firstChunkSize + (firstChunkSize % 2);
  return (
    firstChunkSize >= minimumChunkSize &&
    20 + paddedChunkSize <= bytes.byteLength
  );
}

async function enqueueProfileImageCleanup(
  env: ProfileImageEnv,
  employeeId: string,
  objectKey: string,
  availableAt: string,
) {
  if (!isProfileImageKeyForEmployee(employeeId, objectKey)) return false;
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT OR IGNORE INTO profile_image_cleanup_queue
      (id,employee_id,object_key,status,attempts,available_at,created_at,updated_at)
     VALUES (?,?,?,'pending',0,?,?,?)`,
  )
    .bind(crypto.randomUUID(), employeeId, objectKey, availableAt, now, now)
    .run();
  return true;
}

export async function replaceEmployeeProfileImage(
  env: ProfileImageEnv,
  employeeId: string,
  fileBytes: ArrayBuffer,
  actor: { id: string; role: string },
  expectedPreviousKey?: string | null,
) {
  const bucket = env.PROFILE_IMAGES;
  if (!bucket) throw new Error("R2_PROFILE_IMAGES_NOT_CONFIGURED");
  if (
    fileBytes.byteLength <= 0 ||
    fileBytes.byteLength > MAX_PROFILE_IMAGE_BYTES ||
    !hasValidWebpContainer(fileBytes)
  ) {
    throw new Error("INVALID_PROFILE_IMAGE");
  }
  const employee = await env.DB.prepare(
    "SELECT avatar FROM employees WHERE id=? LIMIT 1",
  )
    .bind(employeeId)
    .first<{ avatar: string | null }>();
  if (!employee) throw new Error("EMPLOYEE_NOT_FOUND");

  const currentKey = String(employee.avatar || "");
  const previousKey = expectedPreviousKey === undefined
    ? currentKey
    : String(expectedPreviousKey || "");
  if (previousKey !== currentKey) throw new Error("PROFILE_IMAGE_UPDATE_CONFLICT");

  const key = keyFor(employeeId);
  const now = new Date();
  const nowIso = now.toISOString();
  const cleanupAt = new Date(
    now.getTime() + PROFILE_IMAGE_UPLOAD_CLEANUP_DELAY_MS,
  ).toISOString();

  // Register the new key for rollback cleanup before writing to R2. If the
  // subsequent D1 transaction fails, the scheduled worker can remove it.
  await enqueueProfileImageCleanup(env, employeeId, key, cleanupAt);
  await bucket.put(key, fileBytes, {
    httpMetadata: {
      contentType: IMAGE_CONTENT_TYPE,
      cacheControl: "private, max-age=300, must-revalidate",
    },
    customMetadata: {
      employeeId,
      uploadedBy: actor.id,
      uploadedRole: actor.role,
    },
  });

  const statements = [
    env.DB.prepare(
      "UPDATE employees SET avatar=? WHERE id=? AND COALESCE(avatar,'')=?",
    ).bind(key, employeeId, previousKey),
    env.DB.prepare(
      "DELETE FROM profile_image_cleanup_queue WHERE object_key=? AND employee_id=? AND EXISTS (SELECT 1 FROM employees WHERE id=? AND avatar=?)",
    ).bind(key, employeeId, employeeId, key),
  ];
  if (
    previousKey &&
    previousKey !== key &&
    isProfileImageKeyForEmployee(employeeId, previousKey)
  ) {
    statements.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO profile_image_cleanup_queue
          (id,employee_id,object_key,status,attempts,available_at,created_at,updated_at)
         SELECT ?,?,?, 'pending',0,?,?,?
          WHERE EXISTS (SELECT 1 FROM employees WHERE id=? AND avatar=?)`,
      ).bind(
        crypto.randomUUID(),
        employeeId,
        previousKey,
        nowIso,
        nowIso,
        nowIso,
        employeeId,
        key,
      ),
    );
  }

  const results = await env.DB.batch(statements);
  if (Number(results[0]?.meta?.changes || 0) !== 1) {
    throw new Error("PROFILE_IMAGE_UPDATE_CONFLICT");
  }
  return { key, size: fileBytes.byteLength };
}

export async function clearEmployeeProfileImage(
  env: ProfileImageEnv,
  employeeId: string,
) {
  const employee = await env.DB.prepare(
    "SELECT avatar FROM employees WHERE id=? LIMIT 1",
  )
    .bind(employeeId)
    .first<{ avatar: string | null }>();
  if (!employee) return false;
  const key = String(employee.avatar || "");
  if (!key) return true;

  if (!isProfileImageKeyForEmployee(employeeId, key)) {
    await env.DB.prepare(
      "UPDATE employees SET avatar=NULL WHERE id=? AND avatar=?",
    )
      .bind(employeeId, key)
      .run();
    return true;
  }

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE employees SET avatar=NULL WHERE id=? AND avatar=?",
    ).bind(employeeId, key),
    env.DB.prepare(
      `INSERT OR IGNORE INTO profile_image_cleanup_queue
        (id,employee_id,object_key,status,attempts,available_at,created_at,updated_at)
       SELECT ?,?,?, 'pending',0,?,?,?
        WHERE NOT EXISTS (SELECT 1 FROM employees WHERE avatar=?)`,
    ).bind(
      crypto.randomUUID(),
      employeeId,
      key,
      now,
      now,
      now,
      key,
    ),
  ]);
  return true;
}

export async function processProfileImageCleanupQueue(
  env: ProfileImageEnv,
  limit = 10,
  at = new Date(),
  random: () => number = Math.random,
) {
  if (!env.PROFILE_IMAGES) {
    return {
      available: false, processed: 0, deleted: 0, skipped: 0,
      failed: 0, deadLettered: 0, reclaimed: 0,
    };
  }
  const requestedLimit = Number.isFinite(limit) ? Math.floor(limit) : 10;
  const boundedLimit = Math.max(1, Math.min(requestedLimit, 50));
  let processed = 0;
  let deleted = 0;
  let skipped = 0;
  let failed = 0;
  let deadLettered = 0;
  let reclaimed = 0;

  for (let index = 0; index < boundedLimit; index += 1) {
    const nowIso = at.toISOString();
    const row = await env.DB.prepare(
      `SELECT id,employee_id,object_key,status,attempts
         FROM profile_image_cleanup_queue
        WHERE (status='pending' AND available_at<=?)
           OR (status='processing' AND (lease_until IS NULL OR lease_until<=?))
        ORDER BY created_at ASC LIMIT 1`,
    )
      .bind(nowIso, nowIso)
      .first<{
        id: string;
        employee_id: string;
        object_key: string;
        status: string;
        attempts: number;
      }>();
    if (!row) break;

    const leaseToken = crypto.randomUUID();
    const leaseUntil = new Date(
      at.getTime() + PROFILE_IMAGE_CLEANUP_LEASE_MS,
    ).toISOString();
    const claim = await env.DB.prepare(
      `UPDATE profile_image_cleanup_queue
          SET status='processing',attempts=attempts+1,lease_token=?,lease_until=?,updated_at=?
        WHERE id=? AND (
          (status='pending' AND available_at<=?)
          OR (status='processing' AND (lease_until IS NULL OR lease_until<=?))
        )`,
    )
      .bind(leaseToken, leaseUntil, nowIso, row.id, nowIso, nowIso)
      .run();
    if (Number(claim.meta?.changes || 0) !== 1) continue;
    if (row.status === "processing") reclaimed += 1;
    processed += 1;
    const attempts = Number(row.attempts || 0) + 1;

    if (!isProfileImageKeyForEmployee(row.employee_id, row.object_key)) {
      await env.DB.prepare(
        `UPDATE profile_image_cleanup_queue
            SET status='dead_letter',attempts=?,last_error='INVALID_PROFILE_IMAGE_KEY',
                lease_token=NULL,lease_until=NULL,updated_at=?
          WHERE id=? AND lease_token=?`,
      )
        .bind(attempts, nowIso, row.id, leaseToken)
        .run();
      deadLettered += 1;
      continue;
    }

    try {
      const reference = await env.DB.prepare(
        "SELECT 1 AS present FROM employees WHERE avatar=? LIMIT 1",
      )
        .bind(row.object_key)
        .first<{ present: number }>();
      if (reference) {
        await env.DB.prepare(
          "DELETE FROM profile_image_cleanup_queue WHERE id=? AND lease_token=?",
        )
          .bind(row.id, leaseToken)
          .run();
        skipped += 1;
        continue;
      }

      await env.PROFILE_IMAGES.delete(row.object_key);
      const remaining = await env.PROFILE_IMAGES.head(row.object_key);
      if (remaining) throw new Error("R2_OBJECT_STILL_EXISTS");
      const result = await env.DB.prepare(
        "DELETE FROM profile_image_cleanup_queue WHERE id=? AND lease_token=?",
      )
        .bind(row.id, leaseToken)
        .run();
      if (Number(result.meta?.changes || 0) === 1) deleted += 1;
    } catch (error) {
      const terminal = attempts >= PROFILE_IMAGE_CLEANUP_MAX_ATTEMPTS;
      const baseDelayMs = Math.min(
        PROFILE_IMAGE_CLEANUP_MAX_BACKOFF_MS,
        60_000 * 2 ** Math.max(0, attempts - 1),
      );
      const jitterLimitMs = Math.min(60_000, Math.floor(baseDelayMs * 0.2));
      const jitterMs = Math.floor(random() * (jitterLimitMs + 1));
      const retryAt = terminal
        ? nowIso
        : new Date(at.getTime() + baseDelayMs + jitterMs).toISOString();
      const errorName = error instanceof Error && error.name
        ? error.name
        : "UnknownError";
      const update = await env.DB.prepare(
        `UPDATE profile_image_cleanup_queue
            SET status=?,attempts=?,available_at=?,last_error=?,
                lease_token=NULL,lease_until=NULL,updated_at=?
          WHERE id=? AND lease_token=?`,
      )
        .bind(
          terminal ? "dead_letter" : "pending",
          attempts,
          retryAt,
          terminal ? `MAX_ATTEMPTS_EXHAUSTED:${errorName}` : errorName,
          nowIso,
          row.id,
          leaseToken,
        )
        .run();
      if (Number(update.meta?.changes || 0) === 1) {
        if (terminal) deadLettered += 1;
        else failed += 1;
      }
    }
  }

  return { available: true, processed, deleted, skipped, failed, deadLettered, reclaimed };
}

export async function getProfileImageCleanupQueueStatus(
  env: ProfileImageEnv,
  at = new Date(),
) {
  try {
    const row = await env.DB.prepare(
      `SELECT
        SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status='processing' THEN 1 ELSE 0 END) AS processing,
        SUM(CASE WHEN status='processing' AND (lease_until IS NULL OR lease_until<=?) THEN 1 ELSE 0 END) AS expiredLeases,
        SUM(CASE WHEN status='dead_letter' THEN 1 ELSE 0 END) AS deadLettered,
        MIN(CASE WHEN status='pending' THEN created_at END) AS oldestPendingAt,
        MAX(updated_at) AS lastUpdated
       FROM profile_image_cleanup_queue`,
    )
      .bind(at.toISOString())
      .first<any>();
    const oldestPendingAt = row?.oldestPendingAt || null;
    const oldestTime = oldestPendingAt ? Date.parse(String(oldestPendingAt)) : NaN;
    return {
      available: true,
      pending: Number(row?.pending || 0),
      processing: Number(row?.processing || 0),
      expiredLeases: Number(row?.expiredLeases || 0),
      deadLettered: Number(row?.deadLettered || 0),
      oldestPendingAt,
      oldestPendingAgeMs: Number.isFinite(oldestTime)
        ? Math.max(0, at.getTime() - oldestTime)
        : 0,
      lastUpdated: row?.lastUpdated || null,
    };
  } catch {
    return {
      available: false,
      pending: 0,
      processing: 0,
      expiredLeases: 0,
      deadLettered: 0,
      oldestPendingAt: null,
      oldestPendingAgeMs: 0,
      lastUpdated: null,
    };
  }
}

export async function handleProfileImageRequest(
  req: Request,
  env: Env,
  actor: Actor | null,
  origin: string,
): Promise<Response | null> {
  const url = new URL(req.url);
  const match = url.pathname.match(/^\/api\/employees\/([^/]+)\/avatar$/);
  if (!match) return null;

  if (!["GET", "POST", "DELETE"].includes(req.method)) {
    return json({ error: "الطريقة غير مدعومة" }, 405, origin);
  }

  const bucket = env.PROFILE_IMAGES;
  if (!bucket) {
    return json({ error: "R2_PROFILE_IMAGES_NOT_CONFIGURED" }, 503, origin);
  }
  if (!actor) return json({ error: "غير مصرح" }, 401, origin);

  const employeeId = decodeURIComponent(match[1]);
  const allowed = req.method === "GET"
    ? await canAccess(env, actor, employeeId)
    : await canWrite(env, actor, employeeId);
  if (!allowed) return json({ error: "غير مصرح" }, 403, origin);

  if (req.method === "GET") {
    const row = await env.DB.prepare(
      "SELECT avatar FROM employees WHERE id=? LIMIT 1",
    )
      .bind(employeeId)
      .first<{ avatar: string | null }>();
    if (!row) return json({ error: "الموظف غير موجود" }, 404, origin);
    const storedKey = String(row.avatar || "");
    if (
      !storedKey ||
      !isProfileImageKeyForEmployee(employeeId, storedKey)
    ) {
      return json({ error: "صورة الموظف غير موجودة" }, 404, origin);
    }
    const object = await bucket.get(storedKey);
    if (!object)
      return json({ error: "صورة الموظف غير موجودة في R2" }, 404, origin);
    const headers = new Headers({
      "content-type": IMAGE_CONTENT_TYPE,
      "cache-control": "private, max-age=300, must-revalidate",
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
    });
    headers.set("etag", object.httpEtag);
    if (object.size !== undefined)
      headers.set("content-length", String(object.size));
    return new Response(object.body, { status: 200, headers });
  }

  if (req.method === "POST") {
    const contentType = (req.headers.get("content-type") || "")
      .split(";", 1)[0]
      .toLowerCase();
    if (contentType !== "multipart/form-data")
      return json(
        { error: "يجب إرسال الصورة بصيغة multipart/form-data" },
        415,
        origin,
      );
    const boundedRequest = await requestWithBodyLimit(
      req,
      MAX_PROFILE_IMAGE_REQUEST_BYTES,
    );
    if (!boundedRequest)
      return json(
        { error: "حجم الطلب يتجاوز الحد المسموح للصورة" },
        413,
        origin,
      );
    const form = await boundedRequest.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File))
      return json({ error: "ملف الصورة مطلوب" }, 400, origin);
    if (file.type !== IMAGE_CONTENT_TYPE)
      return json({ error: "يجب أن تكون الصورة WebP" }, 415, origin);
    if (file.size <= 0 || file.size > MAX_PROFILE_IMAGE_BYTES) {
      return json(
        { error: "حجم صورة الموظف يجب أن يكون أقل من 100 كيلوبايت" },
        413,
        origin,
      );
    }

    const fileBytes = await file.arrayBuffer();
    if (!hasValidWebpContainer(fileBytes)) {
      return json(
        { error: "محتوى الصورة لا يطابق صيغة WebP" },
        415,
        origin,
      );
    }

    const employee = await env.DB.prepare(
      "SELECT id,avatar FROM employees WHERE id=? LIMIT 1",
    )
      .bind(employeeId)
      .first<{ id: string; avatar: string | null }>();
    if (!employee) return json({ error: "الموظف غير موجود" }, 404, origin);
    const previousKey = String(employee.avatar || "");
    const key = keyFor(employeeId);

    await bucket.put(key, fileBytes, {
      httpMetadata: {
        contentType: IMAGE_CONTENT_TYPE,
        cacheControl: "private, max-age=300, must-revalidate",
      },
      customMetadata: {
        employeeId,
        uploadedBy: actor.id,
        uploadedRole: actor.role,
      },
    });

    try {
      await env.DB.prepare("UPDATE employees SET avatar=? WHERE id=?")
        .bind(key, employeeId)
        .run();
    } catch (error) {
      await bucket.delete(key).catch(() => undefined);
      throw error;
    }

    if (
      previousKey &&
      previousKey !== key &&
      isProfileImageKeyForEmployee(employeeId, previousKey)
    )
      await bucket.delete(previousKey).catch(() => undefined);
    return json(
      { ok: true, key, size: file.size, contentType: IMAGE_CONTENT_TYPE },
      200,
      origin,
    );
  }

  if (req.method === "DELETE") {
    const row = await env.DB.prepare(
      "SELECT avatar FROM employees WHERE id=? LIMIT 1",
    )
      .bind(employeeId)
      .first<{ avatar: string | null }>();
    if (!row) return json({ error: "الموظف غير موجود" }, 404, origin);
    const storedKey = String(row.avatar || "");
    await env.DB.prepare("UPDATE employees SET avatar=NULL WHERE id=?")
      .bind(employeeId)
      .run();

    if (isProfileImageKeyForEmployee(employeeId, storedKey)) {
      await bucket.delete(storedKey).catch((error) => {
        console.warn(
          "[profile-image] failed to delete detached R2 object",
          error instanceof Error ? error.name : "UnknownError",
        );
      });
    }

    return json({ ok: true }, 200, origin);
  }

  return json({ error: "الطريقة غير مدعومة" }, 405, origin);
}
