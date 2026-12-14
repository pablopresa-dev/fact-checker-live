/** Reads `--date YYYY-MM-DD` from the command line: the broadcast day of a recording. Exits on a malformed date. */
export function parseDateOption(argv: string[]): string | undefined {
  const i = argv.indexOf("--date");
  if (i < 0) return undefined;
  const value = argv[i + 1] ?? "";
  if (!isIsoDate(value)) {
    console.error(`--date necesita una fecha real con el formato YYYY-MM-DD (recibido: «${value}»)`);
    process.exit(2);
  }
  return value;
}

/** A real calendar day written as YYYY-MM-DD (2026-02-30 is not one). */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
