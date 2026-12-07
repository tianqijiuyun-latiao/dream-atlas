import { HolidayUtil, Solar } from 'lunar-typescript';
import { getLocalIsoDate } from './streak';

export type SubLabelKind = 'festival' | 'solarTerm' | 'lunarMonth' | 'normal';

export interface DayAlmanacInfo {
  isoDate: string;
  year: number;
  month: number;
  day: number;
  weekdayLabel: string;
  isWeekend: boolean;
  lunarMonthText: string; // 如：十一月
  lunarDayText: string; // 如：廿五
  lunarFullText: string; // 如：十一月廿五
  ganZhiYear: string; // 如：丙午年
  zodiac: string; // 如：马
  ganZhiMonth: string;
  ganZhiDay: string;
  solarTerm: string; // 24 节气
  festivals: string[];
  holidayName: string | null;
  holidayBadge: '休' | '班' | null;
  cellSubLabel: string;
  subLabelKind: SubLabelKind;
  constellation: string;
  yi: string[];
  ji: string[];
  chongSha: string;
  pengZu: string;
  jiShen: string[];
  xiongSha: string[];
  shuJiuOrFu: string | null;
  distanceLabel: string;
}

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function formatLunarMonth(raw: string): string {
  const isLeap = raw.startsWith('闰');
  const core = isLeap ? raw.slice(1) : raw;
  const mapped =
    core === '正'
      ? '正月'
      : core === '冬'
        ? '十一月'
        : core === '腊'
          ? '十二月'
          : `${core}月`;
  return isLeap ? `闰${mapped}` : mapped;
}

function normalizeFestivalName(raw: string): string {
  if (raw === '元旦节') return '元旦';
  return raw;
}

export function getDayAlmanac(
  isoDate: string,
  todayIso = getLocalIsoDate()
): DayAlmanacInfo {
  const [y, m, d] = isoDate.split('-').map(Number);
  const solar = Solar.fromYmd(y || 2026, m || 1, d || 1);
  const lunar = solar.getLunar();
  const weekIdx = solar.getWeek(); // 0=周日 .. 6=周六
  const isWeekend = weekIdx === 0 || weekIdx === 6;

  const lunarMonthText = formatLunarMonth(lunar.getMonthInChinese());
  const lunarDayText = lunar.getDayInChinese();
  const lunarFullText = `${lunarMonthText}${lunarDayText}`;

  const rawSolarFests = solar.getFestivals().map(normalizeFestivalName);
  const rawLunarFests = lunar.getFestivals().map(normalizeFestivalName);

  // 补充传统腊月廿三/廿四小年（与国内主流日历习惯一致）
  const extraLunarFests: string[] = [];
  if (lunar.getMonthInChinese() === '腊' && lunar.getDay() === 23 && !rawLunarFests.includes('北小年')) {
    extraLunarFests.push('北小年');
  } else if (lunar.getMonthInChinese() === '腊' && lunar.getDay() === 24 && !rawLunarFests.includes('南小年')) {
    extraLunarFests.push('南小年');
  }

  const festivals = Array.from(new Set([...rawLunarFests, ...rawSolarFests, ...extraLunarFests]));
  const solarTerm = lunar.getJieQi() || '';

  const sj = lunar.getShuJiu();
  const fu = lunar.getFu();
  const shuJiuLabel = sj && sj.getIndex() === 1 ? `${sj.getName()}天` : null;
  const fuLabel = fu && fu.getIndex() === 1 ? fu.getName() : null;
  const shuJiuOrFu = sj ? sj.toFullString() : fu ? fu.toFullString() : null;

  const holiday = HolidayUtil.getHoliday(y, m, d);
  const holidayName = holiday ? normalizeFestivalName(holiday.getName()) : null;
  const holidayBadge: '休' | '班' | null = holiday
    ? holiday.isWork()
      ? '班'
      : '休'
    : null;

  // 日历格子第二行展示优先级：节日 > 节气 > 初一月份 > 数九/三伏首日 > 常规农历日
  let cellSubLabel = lunarDayText;
  let subLabelKind: SubLabelKind = 'normal';

  if (festivals.length > 0) {
    cellSubLabel = festivals[0];
    subLabelKind = 'festival';
  } else if (solarTerm) {
    cellSubLabel = solarTerm;
    subLabelKind = 'solarTerm';
  } else if (lunarDayText === '初一') {
    cellSubLabel = lunarMonthText;
    subLabelKind = 'lunarMonth';
  } else if (shuJiuLabel || fuLabel) {
    cellSubLabel = shuJiuLabel ?? fuLabel!;
    subLabelKind = 'solarTerm';
  }

  const [ty, tm, td] = todayIso.split('-').map(Number);
  const targetMs = Date.UTC(y, m - 1, d);
  const todayMs = Date.UTC(ty, tm - 1, td);
  const diffDays = Math.round((targetMs - todayMs) / 86_400_000);
  const distanceLabel =
    diffDays === 0
      ? '今天'
      : diffDays > 0
        ? `距离 ${y}年${m}月${d}日 还有 ${diffDays} 天`
        : `距今已过去 ${Math.abs(diffDays)} 天`;

  return {
    isoDate,
    year: y,
    month: m,
    day: d,
    weekdayLabel: WEEKDAY_NAMES[weekIdx] ?? '',
    isWeekend,
    lunarMonthText,
    lunarDayText,
    lunarFullText,
    ganZhiYear: `${lunar.getYearInGanZhi()}年`,
    zodiac: lunar.getYearShengXiao(),
    ganZhiMonth: `${lunar.getMonthInGanZhi()}月`,
    ganZhiDay: `${lunar.getDayInGanZhi()}日`,
    solarTerm,
    festivals,
    holidayName,
    holidayBadge,
    cellSubLabel,
    subLabelKind,
    constellation: `${solar.getXingZuo()}座`,
    yi: lunar.getDayYi(),
    ji: lunar.getDayJi(),
    chongSha: `冲${lunar.getDayChongDesc()} 煞${lunar.getDaySha()}`,
    pengZu: `${lunar.getPengZuGan()} ${lunar.getPengZuZhi()}`,
    jiShen: lunar.getDayJiShen(),
    xiongSha: lunar.getDayXiongSha(),
    shuJiuOrFu,
    distanceLabel
  };
}
