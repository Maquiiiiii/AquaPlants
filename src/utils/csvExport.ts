export type CsvCellValue = string | number | null | undefined;

const FORMULA_PREFIX_REGEX = /^[=+\-@]/;
const CSV_NEEDS_QUOTES_REGEX = /[",\r\n]/;

function formatCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  const neutralized = FORMULA_PREFIX_REGEX.test(value) ? `'${value}` : value;
  if (CSV_NEEDS_QUOTES_REGEX.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

/**
 * Construye contenido CSV RFC 4180 con BOM UTF-8 (`\uFEFF`) y neutralización
 * de CSV Injection únicamente para cadenas que inicien con `=`, `+`, `-` o `@`.
 */
export function buildCsvContent(
  headers: string[],
  rows: Array<Array<CsvCellValue>>,
): string {
  const lines = [
    headers.map((h) => formatCsvCell(h)).join(','),
    ...rows.map((row) => row.map((cell) => formatCsvCell(cell)).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

/**
 * Genera el CSV seguro y dispara su descarga en el navegador.
 */
export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<CsvCellValue>>,
): void {
  const content = buildCsvContent(headers, rows);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
