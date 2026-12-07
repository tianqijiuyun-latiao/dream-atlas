import { describe, expect, it } from 'vitest';
import { getDayAlmanac } from '../lunarCalendar';

describe('lunarCalendar (offline lunar, holidays, solar terms & almanac)', () => {
  it('computes 2027 New Year and Spring Festival holidays accurately', () => {
    const jan1 = getDayAlmanac('2027-01-01', '2026-12-05');
    expect(jan1.cellSubLabel).toBe('元旦');
    expect(jan1.subLabelKind).toBe('festival');
    expect(jan1.holidayBadge).toBe('休');

    const jan2 = getDayAlmanac('2027-01-02', '2026-12-05');
    expect(jan2.lunarFullText).toBe('十一月廿五');
    expect(jan2.ganZhiYear).toBe('丙午年');
    expect(jan2.zodiac).toBe('马');
    expect(jan2.holidayBadge).toBe('休');
    expect(jan2.yi.length).toBeGreaterThan(0);
    expect(jan2.ji.length).toBeGreaterThan(0);
    expect(jan2.distanceLabel).toBe('距离 2027年1月2日 还有 28 天');

    const jan5 = getDayAlmanac('2027-01-05', '2026-12-05');
    expect(jan5.cellSubLabel).toBe('小寒');
    expect(jan5.subLabelKind).toBe('solarTerm');

    const jan31 = getDayAlmanac('2027-01-31', '2026-12-05');
    expect(jan31.holidayBadge).toBe('班');
    expect(jan31.cellSubLabel).toBe('南小年');

    const feb5 = getDayAlmanac('2027-02-05', '2026-12-05');
    expect(feb5.cellSubLabel).toBe('除夕');
    expect(feb5.holidayBadge).toBe('休');

    const feb6 = getDayAlmanac('2027-02-06', '2026-12-05');
    expect(feb6.cellSubLabel).toBe('春节');
    expect(feb6.holidayBadge).toBe('休');
  });
});
