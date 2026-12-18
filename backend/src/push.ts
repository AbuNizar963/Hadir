import {
  sendPushNotification,
  type PushSubscriptionData,
} from "@mmmike/web-push/send";

export type { PushSubscriptionData };

export type PushEnv = {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
};

export function isAllowedWebPushEndpoint(value: string): boolean {
  try {
    const endpoint = new URL(value);
    if (
      endpoint.protocol !== "https:" ||
      endpoint.username ||
      endpoint.password ||
      (endpoint.port && endpoint.port !== "443") ||
      endpoint.hash
    )
      return false;
    const host = endpoint.hostname.toLowerCase();
    return (
      host === "fcm.googleapis.com" ||
      host === "web.push.apple.com" ||
      host === "push.services.mozilla.com" ||
      host.endsWith(".push.services.mozilla.com") ||
      host === "notify.windows.com" ||
      host.endsWith(".notify.windows.com")
    );
  } catch {
    return false;
  }
}

export async function sendUserPush(
  env: PushEnv,
  subscription: PushSubscriptionData,
  payload: {
    title: string;
    body: string;
    url?: string;
    tag?: string;
    type?: string;
  },
) {
  const publicKey = String(env.VAPID_PUBLIC_KEY || "").trim();
  const privateKey = String(env.VAPID_PRIVATE_KEY || "").trim();
  const subject = String(env.VAPID_SUBJECT || "").trim();
  if (!publicKey || !privateKey || !subject)
    return { ok: false, configured: false };
  if (!isAllowedWebPushEndpoint(subscription.endpoint))
    return { ok: false, configured: true, status: 400, error: "PUSH_ENDPOINT_NOT_ALLOWED" };
  try {
    const result = await sendPushNotification(
      subscription,
      {
        title: payload.title,
        body: payload.body,
        icon: "/pwa-icon-192.png",
        badge: "/pwa-icon-192.png",
        tag: payload.tag || `hadir-${payload.type || "notification"}`,
        data: { url: payload.url || "/", type: payload.type || "info" },
      },
      { publicKey, privateKey, subject },
    );
    return { ok: Boolean(result), configured: true };
  } catch (error) {
    const status = Number(
      (error as any)?.status || (error as any)?.statusCode || 0,
    );
    return {
      ok: false,
      configured: true,
      status,
      error: "PUSH_PROVIDER_FAILED",
    };
  }
}
