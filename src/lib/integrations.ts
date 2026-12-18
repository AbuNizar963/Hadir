import { recordDiagnostic } from "@/lib/systemDiagnostics";

export type IntegrationEvent = {
  type: string;
  timestamp: string;
  actorId?: string;
  employeeId?: string;
  payload: Record<string, unknown>;
};
export type IntegrationProvider =
  | "webhook"
  | "github"
  | "n8n"
  | "make"
  | "zapier"
  | "power-automate"
  | "custom";
export interface IntegrationAdapter {
  provider: IntegrationProvider;
  name: string;
  enabled: boolean;
  send(event: IntegrationEvent): Promise<void>;
}
const configured = (import.meta.env.VITE_INTEGRATION_WEBHOOK_URL || "").trim();
const enabled = import.meta.env.VITE_INTEGRATIONS_ENABLED !== "false";
export const integrationConfig = {
  enabled,
  providers: (
    import.meta.env.VITE_INTEGRATION_PROVIDERS ||
    "webhook,github,n8n,make,zapier,power-automate"
  )
    .split(",")
    .map((v: string) => v.trim())
    .filter(Boolean) as IntegrationProvider[],
};
export async function emitIntegrationEvent(event: IntegrationEvent) {
  if (!enabled || !configured) return;
  try {
    const response = await fetch(configured, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "hadir", version: 1, event }),
      keepalive: true,
    });
    if (!response.ok) {
      recordDiagnostic(
        "warning",
        "INTEGRATION_WEBHOOK_REJECTED",
        "رفض webhook استلام الحدث؛ لن يؤثر ذلك في تسجيل الحضور.",
        new Error(`HTTP ${response.status}`),
        {
          operation: "integration.webhook.deliver",
          httpStatus: response.status,
        },
      );
    }
  } catch (error) {
    recordDiagnostic(
      "warning",
      "INTEGRATION_WEBHOOK_DELIVERY_FAILED",
      "تعذر إرسال حدث التكامل؛ لن يؤثر ذلك في تسجيل الحضور.",
      error,
      { operation: "integration.webhook.deliver" },
    );
  }
}
export function integrationHealth() {
  return {
    enabled: integrationConfig.enabled,
    webhookConfigured: Boolean(configured),
    providers: integrationConfig.providers,
  };
}
