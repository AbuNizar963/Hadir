import { getBackendApiUrl } from "@/lib/apiUrl";
const API_URL = getBackendApiUrl();
export function employeeAvatarUrl(
  value: string | null | undefined,
  employeeId: string,
): string | null {
  if (!value) return null;
  if (/^(https?:|data:|blob:)/i.test(value)) return value;
  return `${API_URL}/api/employees/${encodeURIComponent(employeeId)}/avatar`;
}
