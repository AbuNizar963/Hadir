import { getBackendApiUrl } from "@/lib/apiUrl";
const API_URL = getBackendApiUrl();

export async function revokeServerSession(token = ""): Promise<void> {
  const value = token.trim();
  try {
    const headers = new Headers();
    if (value) headers.set("authorization", `Bearer ${value}`);
    await fetch(`${API_URL}/api/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers,
      keepalive: true,
    });
  } catch {
    // Explicit local logout still completes if the network is unavailable.
    // The persistent server cookie is cleared on the next successful logout request.
  }
}
