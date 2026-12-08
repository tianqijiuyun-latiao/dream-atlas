import { describe, expect, it } from 'vitest';
import { computeVirtualGridRange, computeVirtualListRange } from '../../hooks/useVirtualWindow';

describe('virtualWindow range math', () => {
  it('handles empty and small vaults without virtualization overhead', () => {
    const empty = computeVirtualGridRange({
      itemCount: 0,
      containerWidth: 1200,
      scrollTop: 0,
      viewportHeight: 800,
      minColWidth: 310,
      gap: 16,
      rowHeight: 280
    });
    expect(empty.startIndex).toBe(0);
    expect(empty.endIndex).toBe(0);

    const small = computeVirtualGridRange({
      itemCount: 15,
      containerWidth: 1200,
      scrollTop: 300,
      viewportHeight: 800,
      minColWidth: 310,
      gap: 16,
      rowHeight: 280
    });
    expect(small.startIndex).toBe(0);
    expect(small.endIndex).toBe(15);
    expect(small.topSpacer).toBe(0);
    expect(small.bottomSpacer).toBe(0);
  });

  it('bounds mounted grid cards in O(1) viewport slice for 10,000 dreams', () => {
    const narrow = computeVirtualGridRange({
      itemCount: 10_000,
      containerWidth: 360,
      scrollTop: 12_000,
      viewportHeight: 800,
      minColWidth: 310,
      gap: 16,
      rowHeight: 280,
      overscanRows: 2
    });
    expect(narrow.columns).toBe(1);
    expect(narrow.endIndex - narrow.startIndex).toBeLessThanOrEqual(20);
    expect(narrow.topSpacer).toBeGreaterThan(0);
    expect(narrow.bottomSpacer).toBeGreaterThan(0);

    const wideTop = computeVirtualGridRange({
      itemCount: 10_000,
      containerWidth: 1400,
      scrollTop: 0,
      viewportHeight: 900,
      minColWidth: 310,
      gap: 16,
      rowHeight: 280,
      overscanRows: 2
    });
    expect(wideTop.columns).toBe(4);
    expect(wideTop.startIndex).toBe(0);
    expect(wideTop.endIndex - wideTop.startIndex).toBeLessThanOrEqual(32);

    const wideMid = computeVirtualGridRange({
      itemCount: 10_000,
      containerWidth: 1400,
      scrollTop: 150_000,
      viewportHeight: 900,
      minColWidth: 310,
      gap: 16,
      rowHeight: 280,
      overscanRows: 2
    });
    expect(wideMid.startIndex).toBeLessThanOrEqual(wideMid.endIndex);
    expect(wideMid.endIndex).toBeLessThanOrEqual(10_000);
    expect(wideMid.endIndex - wideMid.startIndex).toBeLessThanOrEqual(36);
    expect(wideMid.topSpacer).toBeGreaterThan(wideTop.topSpacer);
    expect(wideMid.bottomSpacer).toBeLessThan(wideTop.bottomSpacer);

    const wideBottom = computeVirtualGridRange({
      itemCount: 10_000,
      containerWidth: 1400,
      scrollTop: wideMid.totalRows * 296,
      viewportHeight: 900,
      minColWidth: 310,
      gap: 16,
      rowHeight: 280,
      overscanRows: 2
    });
    expect(wideBottom.endIndex).toBe(10_000);
    expect(wideBottom.bottomSpacer).toBe(0);
  });

  it('bounds mounted timeline list items cleanly up to 10,000 items', () => {
    const empty = computeVirtualListRange({
      itemCount: 0,
      scrollTop: 0,
      viewportHeight: 800,
      itemHeight: 172,
      gap: 14
    });
    expect(empty).toEqual({ startIndex: 0, endIndex: 0, topSpacer: 0, bottomSpacer: 0 });

    const small = computeVirtualListRange({
      itemCount: 15,
      scrollTop: 100,
      viewportHeight: 800,
      itemHeight: 172,
      gap: 14
    });
    expect(small).toEqual({ startIndex: 0, endIndex: 15, topSpacer: 0, bottomSpacer: 0 });

    const large = computeVirtualListRange({
      itemCount: 10_000,
      scrollTop: 200_000,
      viewportHeight: 850,
      itemHeight: 172,
      gap: 14,
      overscanItems: 4
    });
    expect(large.startIndex).toBeGreaterThan(900);
    expect(large.endIndex).toBeLessThan(10_000);
    expect(large.endIndex - large.startIndex).toBeLessThanOrEqual(20);
    expect(large.topSpacer).toBeGreaterThan(0);
    expect(large.bottomSpacer).toBeGreaterThan(0);
  });
});
