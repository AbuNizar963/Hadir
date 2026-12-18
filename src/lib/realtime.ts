import { getBackendApiUrl } from "@/lib/apiUrl";
import { getRealtimeReconnectDelay } from "./realtimeBackoff";

const API_URL = getBackendApiUrl();

let socket: WebSocket | null = null;
let reconnectTimer: number | null = null;
let pollTimer: number | null = null;
let stopped = false;
let connected = false;
let reconnectAttempts = 0;
const seenEventIds = new Set<string>();

function rememberEvent(eventId: unknown): boolean {
  if (typeof eventId !== "string" || !eventId) return true;
  if (seenEventIds.has(eventId)) return false;
  seenEventIds.add(eventId);
  if (seenEventIds.size > 512) {
    const oldest = seenEventIds.values().next().value;
    if (oldest) seenEventIds.delete(oldest);
  }
  return true;
}

function getToken(): string {
  if (typeof window === "undefined") return "";

  return (
    localStorage.getItem("hadir.api.token.admin") ||
    localStorage.getItem("hadir.api.token.employee") ||
    localStorage.getItem("hadir.api.token") ||
    localStorage.getItem("hadir.auth.token") ||
    ""
  );
}

function clearPoll() {
  if (typeof window === "undefined") return;

  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
  }

  pollTimer = null;
}

function clearReconnectTimer() {
  if (reconnectTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(reconnectTimer);
  }

  reconnectTimer = null;
}

function scheduleReconnect() {
  if (
    stopped ||
    typeof window === "undefined" ||
    socket ||
    reconnectTimer !== null
  ) {
    return;
  }

  const delay = getRealtimeReconnectDelay(reconnectAttempts);
  reconnectAttempts = Math.min(reconnectAttempts + 1, 32);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

function scheduleFallbackPoll() {
  if (
    stopped ||
    connected ||
    socket !== null ||
    typeof window === "undefined" ||
    pollTimer !== null ||
    !getToken()
  ) {
    return;
  }

  pollTimer = window.setInterval(() => {
    if (
      stopped ||
      connected ||
      socket !== null ||
      !getToken() ||
      document.visibilityState !== "visible"
    ) {
      return;
    }

    window.dispatchEvent(new Event("hadir:d1-view-changed"));
  }, 120000);
}

function connect() {
  if (stopped || typeof window === "undefined" || socket) return;

  clearReconnectTimer();
  const token = getToken();
  if (!token) {
    connected = false;
    scheduleFallbackPoll();
    return;
  }

  const wsUrl =
    API_URL.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:") +
    "/api/realtime?token=" +
    encodeURIComponent(token);

  try {
    const ws = new WebSocket(wsUrl);
    socket = ws;

    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(String(event.data)) as {
          type?: string;
          eventId?: string;
          timestamp?: string;
          path?: string;
          method?: string;
        };

        if (payload.type === "cloud-data-changed" && rememberEvent(payload.eventId)) {
          window.dispatchEvent(
            new CustomEvent("hadir:cloud-data-changed", {
              detail: payload,
            }),
          );
        }
      } catch {
        // Ignore malformed realtime messages.
      }
    };

    ws.onopen = () => {
      clearReconnectTimer();
      reconnectAttempts = 0;
      connected = true;
      clearPoll();
      // Re-read the authoritative API state after every connection/reconnection;
      // WebSocket invalidations are best-effort and do not replay missed events.
      const eventId = `reconnect-${Date.now()}-${reconnectAttempts}`;
      window.dispatchEvent(
        new CustomEvent("hadir:cloud-data-changed", {
          detail: {
            type: "cloud-data-changed",
            eventId,
            timestamp: new Date().toISOString(),
            path: "*",
            method: "SYNC",
          },
        }),
      );
      window.dispatchEvent(
        new CustomEvent("hadir:realtime-status", {
          detail: { connected: true },
        }),
      );
    };

    ws.onclose = () => {
      if (socket === ws) {
        socket = null;
      }

      connected = false;
      window.dispatchEvent(
        new CustomEvent("hadir:realtime-status", {
          detail: { connected: false },
        }),
      );
      scheduleFallbackPoll();

      scheduleReconnect();
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // Ignore socket close failures.
      }
    };
  } catch {
    connected = false;
    scheduleFallbackPoll();
    scheduleReconnect();
  }
}

export function startRealtimeSync() {
  stopped = false;
  connected = false;
  clearPoll();
  connect();
}

export function stopRealtimeSync() {
  stopped = true;
  connected = false;
  socket?.close();
  socket = null;

  clearReconnectTimer();
  reconnectAttempts = 0;
  clearPoll();
}

if (typeof window !== "undefined") {
  window.addEventListener("hadir:auth-token-changed", () => {
    clearPoll();
    clearReconnectTimer();
    reconnectAttempts = 0;
    socket?.close();
    socket = null;
    connected = false;
    connect();
  });

  window.addEventListener("storage", (event) => {
    if (
      [
        "hadir.api.token.admin",
        "hadir.api.token.employee",
        "hadir.api.token",
        "hadir.auth.token",
      ].includes(event.key || "")
    ) {
      clearPoll();
      clearReconnectTimer();
      reconnectAttempts = 0;
      socket?.close();
      socket = null;
      connected = false;

      if (event.newValue) {
        connect();
      } else {
        window.dispatchEvent(
          new CustomEvent("hadir:realtime-status", {
            detail: { connected: false },
          }),
        );
      }
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      if (getToken() && !socket) {
        connect();
      }

      window.dispatchEvent(new Event("hadir:d1-view-changed"));
    }
  });
}
