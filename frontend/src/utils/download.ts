/**
 * Merkezi dosya indirme yardımcıları (JSON, CSV, düz metin / yapılandırma).
 * Tüm ekranlarda tekrarlanan Blob + ObjectURL kodunu tek yerde toplar.
 */

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function downloadJsonFile(filename: string, payload: unknown): void {
  downloadTextFile(
    filename,
    JSON.stringify(payload, null, 2),
    "application/json;charset=utf-8",
  );
}

export function escapeCsvCell(value: unknown): string {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

export function buildCsvContent(
  headers: string[],
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  return "\uFEFF" + lines.join("\r\n");
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): void {
  downloadTextFile(filename, buildCsvContent(headers, rows), "text/csv;charset=utf-8");
}
