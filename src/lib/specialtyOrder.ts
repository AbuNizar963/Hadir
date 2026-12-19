/**
 * Normalize specialty labels only for ordering comparisons.
 * Keep the original label untouched for display and persisted assignments.
 */
export function normalizeSpecialtyOrderKey(value: unknown): string {
  return String(value ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
}

export function createSpecialtyOrderIndex(configuredSpecialties: readonly string[]): Map<string, number> {
  const index = new Map<string, number>();
  configuredSpecialties.forEach((specialty, position) => {
    const key = normalizeSpecialtyOrderKey(specialty);
    if (key && !index.has(key)) index.set(key, position);
  });
  return index;
}

export function sortSpecialtiesByConfiguredOrder(
  selectedSpecialties: readonly string[],
  configuredSpecialties: readonly string[],
): string[] {
  const orderIndex = createSpecialtyOrderIndex(configuredSpecialties);
  return [...selectedSpecialties].sort((left, right) =>
    (orderIndex.get(normalizeSpecialtyOrderKey(left)) ?? Number.MAX_SAFE_INTEGER)
      - (orderIndex.get(normalizeSpecialtyOrderKey(right)) ?? Number.MAX_SAFE_INTEGER)
    || normalizeSpecialtyOrderKey(left).localeCompare(normalizeSpecialtyOrderKey(right), "ar"),
  );
}
