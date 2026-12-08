import { RefObject, useCallback, useEffect, useState } from 'react';

export interface VirtualGridParams {
  itemCount: number;
  containerWidth: number;
  scrollTop: number;
  viewportHeight: number;
  minColWidth: number;
  gap: number;
  rowHeight: number;
  overscanRows?: number;
  directThreshold?: number;
}

export interface VirtualGridRange {
  columns: number;
  startIndex: number;
  endIndex: number;
  topSpacer: number;
  bottomSpacer: number;
  totalRows: number;
}

export function computeVirtualGridRange(params: VirtualGridParams): VirtualGridRange {
  const {
    itemCount,
    containerWidth,
    scrollTop,
    viewportHeight,
    minColWidth,
    gap,
    rowHeight,
    overscanRows = 2,
    directThreshold = 40
  } = params;

  if (itemCount <= 0) {
    return {
      columns: 1,
      startIndex: 0,
      endIndex: 0,
      topSpacer: 0,
      bottomSpacer: 0,
      totalRows: 0
    };
  }

  const effectiveWidth = Math.max(containerWidth, minColWidth);
  const columns = Math.max(1, Math.floor((effectiveWidth + gap) / (minColWidth + gap)));
  const totalRows = Math.ceil(itemCount / columns);

  if (itemCount <= directThreshold) {
    return {
      columns,
      startIndex: 0,
      endIndex: itemCount,
      topSpacer: 0,
      bottomSpacer: 0,
      totalRows
    };
  }

  const stride = Math.max(1, rowHeight + gap);
  const clampedScroll = Math.max(0, scrollTop);
  const firstVisibleRow = Math.floor(clampedScroll / stride);
  const visibleRows = Math.max(1, Math.ceil(Math.max(viewportHeight, stride) / stride));
  const startRow = Math.max(0, firstVisibleRow - overscanRows);
  const endRow = Math.min(totalRows, firstVisibleRow + visibleRows + overscanRows);

  const startIndex = Math.min(itemCount, startRow * columns);
  const endIndex = Math.min(itemCount, endRow * columns);

  return {
    columns,
    startIndex,
    endIndex,
    topSpacer: startRow * stride,
    bottomSpacer: Math.max(0, (totalRows - endRow) * stride),
    totalRows
  };
}

export interface VirtualListParams {
  itemCount: number;
  scrollTop: number;
  viewportHeight: number;
  itemHeight: number;
  gap: number;
  overscanItems?: number;
  directThreshold?: number;
}

export interface VirtualListRange {
  startIndex: number;
  endIndex: number;
  topSpacer: number;
  bottomSpacer: number;
}

export function computeVirtualListRange(params: VirtualListParams): VirtualListRange {
  const {
    itemCount,
    scrollTop,
    viewportHeight,
    itemHeight,
    gap,
    overscanItems = 4,
    directThreshold = 40
  } = params;

  if (itemCount <= 0) {
    return { startIndex: 0, endIndex: 0, topSpacer: 0, bottomSpacer: 0 };
  }
  if (itemCount <= directThreshold) {
    return { startIndex: 0, endIndex: itemCount, topSpacer: 0, bottomSpacer: 0 };
  }

  const stride = Math.max(1, itemHeight + gap);
  const clampedScroll = Math.max(0, scrollTop);
  const firstVisible = Math.floor(clampedScroll / stride);
  const visibleCount = Math.max(1, Math.ceil(Math.max(viewportHeight, stride) / stride));
  const startIndex = Math.max(0, firstVisible - overscanItems);
  const endIndex = Math.min(itemCount, firstVisible + visibleCount + overscanItems);

  return {
    startIndex,
    endIndex,
    topSpacer: startIndex * stride,
    bottomSpacer: Math.max(0, (itemCount - endIndex) * stride)
  };
}

interface UseVirtualWindowOptions {
  scrollContainerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  mode: 'gallery' | 'list';
  itemCount: number;
  minColWidth?: number;
  galleryGap?: number;
  galleryRowHeight?: number;
  listGap?: number;
  listItemHeight?: number;
}

export function useVirtualWindow(opts: UseVirtualWindowOptions): VirtualGridRange {
  const {
    scrollContainerRef,
    contentRef,
    mode,
    itemCount,
    minColWidth = 310,
    galleryGap = 16,
    galleryRowHeight = 280,
    listGap = 14,
    listItemHeight = 172
  } = opts;

  const [metrics, setMetrics] = useState({
    width: 960,
    viewportHeight: 720,
    relativeScrollTop: 0
  });

  const measure = useCallback(() => {
    const scrollEl = scrollContainerRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl) return;

    const viewportHeight = scrollEl.clientHeight || 720;
    const scrollTop = scrollEl.scrollTop || 0;
    let width = scrollEl.clientWidth || 960;
    let relativeScrollTop = scrollTop;

    if (contentEl) {
      const sRect = scrollEl.getBoundingClientRect();
      const cRect = contentEl.getBoundingClientRect();
      if (cRect.width > 0) width = cRect.width;
      const offsetTop = cRect.top - sRect.top + scrollTop;
      relativeScrollTop = Math.max(0, scrollTop - offsetTop);
    }

    setMetrics(prev => {
      if (
        Math.abs(prev.width - width) < 2 &&
        Math.abs(prev.viewportHeight - viewportHeight) < 2 &&
        Math.abs(prev.relativeScrollTop - relativeScrollTop) < 12
      ) {
        return prev;
      }
      return { width, viewportHeight, relativeScrollTop };
    });
  }, [contentRef, scrollContainerRef]);

  useEffect(() => {
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;

    let rafId = 0;
    const scheduleMeasure = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        measure();
      });
    };

    measure();
    scrollEl.addEventListener('scroll', scheduleMeasure, { passive: true });
    const ro = new ResizeObserver(scheduleMeasure);
    ro.observe(scrollEl);
    if (contentRef.current) {
      ro.observe(contentRef.current);
    }

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      scrollEl.removeEventListener('scroll', scheduleMeasure);
      ro.disconnect();
    };
  }, [contentRef, measure, scrollContainerRef, mode, itemCount]);

  if (mode === 'gallery') {
    return computeVirtualGridRange({
      itemCount,
      containerWidth: metrics.width,
      scrollTop: metrics.relativeScrollTop,
      viewportHeight: metrics.viewportHeight,
      minColWidth,
      gap: galleryGap,
      rowHeight: galleryRowHeight
    });
  }

  const listRange = computeVirtualListRange({
    itemCount,
    scrollTop: metrics.relativeScrollTop,
    viewportHeight: metrics.viewportHeight,
    itemHeight: listItemHeight,
    gap: listGap
  });

  return {
    columns: 1,
    startIndex: listRange.startIndex,
    endIndex: listRange.endIndex,
    topSpacer: listRange.topSpacer,
    bottomSpacer: listRange.bottomSpacer,
    totalRows: itemCount
  };
}
