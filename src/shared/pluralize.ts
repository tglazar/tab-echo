export type PluralForms = readonly [one: string, few: string, many: string];

export function pluralizePl(count: number, forms: PluralForms): string {
  const abs = Math.abs(Math.trunc(count));
  if (abs === 1) return forms[0];
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return forms[1];
  }
  return forms[2];
}

export function countLabelPl(count: number, forms: PluralForms): string {
  return `${count} ${pluralizePl(count, forms)}`;
}
