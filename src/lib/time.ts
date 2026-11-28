import { formatDistanceToNowStrict } from "date-fns";

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "unknown time";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown time";
  try {
    return formatDistanceToNowStrict(d, { addSuffix: true });
  } catch {
    return "unknown time";
  }
}
