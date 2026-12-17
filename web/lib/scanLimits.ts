/**
 * Parse a positive whole-number environment limit without allowing a malformed
 * value to disable a comparison through `NaN`.
 */
export function positiveSafeIntegerOrDefault(
  value: string | undefined,
  defaultValue: number
): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : defaultValue;
}
