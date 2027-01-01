/** Excel uchun UTF-8. Xodim nomlari formula sifatida ochilmasin. */
export function exportCsv(rows: readonly (readonly (string | number)[])[]) {
  return "\uFEFF" + rows.map(row => row.map(value => {
    if (typeof value === "number") return String(value);
    const text = value.replace(/[\r\n\t]/g, " ").trim();
    const safe = /^[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
}
