import { describe, expect, it } from 'vite-plus/test';
import { countLabelPl, pluralizePl } from '../src/shared/pluralize';

const DUP_FORMS = ['duplikat', 'duplikaty', 'duplikatów'] as const;
const CARD_FORMS = ['kartę', 'karty', 'kart'] as const;

describe('pluralizePl', () => {
  it('selects the correct Polish plural form across edge cases', () => {
    const cases: Array<[number, string]> = [
      [0, 'duplikatów'],
      [1, 'duplikat'],
      [2, 'duplikaty'],
      [4, 'duplikaty'],
      [5, 'duplikatów'],
      [12, 'duplikatów'],
      [14, 'duplikatów'],
      [21, 'duplikatów'],
      [22, 'duplikaty'],
      [25, 'duplikatów'],
      [112, 'duplikatów'],
    ];

    for (const [count, expected] of cases) {
      expect(pluralizePl(count, DUP_FORMS)).toBe(expected);
    }
  });

  it('formats count with pluralized noun', () => {
    expect(countLabelPl(1, CARD_FORMS)).toBe('1 kartę');
    expect(countLabelPl(3, CARD_FORMS)).toBe('3 karty');
    expect(countLabelPl(7, CARD_FORMS)).toBe('7 kart');
    expect(countLabelPl(1, ['okno', 'okna', 'okien'])).toBe('1 okno');
    expect(countLabelPl(3, ['okno', 'okna', 'okien'])).toBe('3 okna');
    expect(countLabelPl(5, ['okno', 'okna', 'okien'])).toBe('5 okien');
    expect(countLabelPl(1, ['snapshot', 'snapshoty', 'snapshotów'])).toBe('1 snapshot');
    expect(countLabelPl(4, ['snapshot', 'snapshoty', 'snapshotów'])).toBe('4 snapshoty');
    expect(countLabelPl(12, ['snapshot', 'snapshoty', 'snapshotów'])).toBe('12 snapshotów');
  });
});
