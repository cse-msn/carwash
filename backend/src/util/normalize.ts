export function normalizeReg(s: string): string {
  return s.toUpperCase().replace(/[\s-]/g, '');
}
/** Returns 10-digit Indian mobile or null. Accepts +91 / 91 / 0 prefixes and separators. */
export function normalizeMobile(s: string): string | null {
  let d = s.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9][0-9]{9}$/.test(d) ? d : null;
}
export function maskMobile(m: string): string {
  return m.length === 10 ? `${m.slice(0, 2)}****${m.slice(6)}` : '****';
}
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);
