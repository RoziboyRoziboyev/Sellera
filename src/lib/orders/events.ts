/**
 * Telegram yordamchi hodisalari (_arm, cancel_ask, cancel_back) bazada saqlanadi;
 * panel va kabinetdagi buyurtma tarixida ko'rsatilmaydi.
 */
export function isVisibleOrderEvent(event: {
  type: string;
  data?: unknown;
}): boolean {
  if (event.type !== "telegram_action") return true;
  if (!event.data || typeof event.data !== "object" || Array.isArray(event.data)) {
    return true;
  }
  const action = (event.data as Record<string, unknown>).action;
  return !(
    typeof action === "string" &&
    (action.endsWith("_arm") || action === "cancel_ask" || action === "cancel_back")
  );
}
