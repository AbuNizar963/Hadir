import { administratorCanAccessEmployee } from "./organizational-scope";
import { requestWithBodyLimit } from "./request-body-limit.js";
type Role = "owner" | "manager" | "supervisor" | "staff";
type Actor = { id: string; username?: string; name: string; role: Role };
type Env = { DB: D1Database; PROFILE_IMAGES?: R2Bucket };

const MAX_PROFILE_IMAGE_BYTES = 100 * 1024;
const MAX_PROFILE_IMAGE_REQUEST_BYTES = 128 * 1024;
const IMAGE_CONTENT_TYPE = "image/webp";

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

export async function handleProfileImageRequest(
  req: Request,
  env: Env,
  actor: Actor | null,
  origin: string,
): Promise<Response | null> {
  const url = new URL(req.url);
  const match = url.pathname.match(/^\/api\/employees\/([^/]+)\/avatar$/);
  if (!match) return null;

  const bucket = env.PROFILE_IMAGES;
  if (!bucket) {
    return json({ error: "R2_PROFILE_IMAGES_NOT_CONFIGURED" }, 503, origin);
  }
  if (!actor) return json({ error: "غير مصرح" }, 401, origin);

  const employeeId = decodeURIComponent(match[1]);
  if (!(await canAccess(env, actor, employeeId)))
    return json({ error: "غير مصرح" }, 403, origin);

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
    if (!(await canWrite(env, actor, employeeId)))
      return json({ error: "لا تملك صلاحية تغيير هذه الصورة" }, 403, origin);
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
    if (!(await canWrite(env, actor, employeeId)))
      return json({ error: "لا تملك صلاحية حذف هذه الصورة" }, 403, origin);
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
