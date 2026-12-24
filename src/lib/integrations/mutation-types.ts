export type MutationFailureCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "CONFIRM_OPEN_ORDERS"
  | "DRAFT_ONLY"
  | "PARTIAL_FAILURE"
  | "DB_ERROR"
  | "PLAN_LIMIT"
  | "SUBSCRIPTION_INACTIVE";

export type MutationFailure = {
  ok: false;
  code: MutationFailureCode;
  error: string;
  fieldErrors?: Record<string, string>;
  warnings?: string[];
};

export function formatZodErrors(
  issues: { path: PropertyKey[]; message: string }[],
): {
  message: string;
  fieldErrors: Record<string, string>;
} {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join(".") || "_form";
    if (!fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }
  const first = issues[0]?.message ?? "Kiritilgan ma'lumotlar noto'g'ri";
  return { message: first, fieldErrors };
}
