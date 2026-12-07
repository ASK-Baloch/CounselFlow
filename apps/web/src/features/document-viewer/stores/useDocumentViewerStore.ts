'use client';
import { create } from 'zustand';

/**
 * Where the viewer should go: a page range and, for a validated chat citation (ADR-011), the exact
 * quote to highlight on the text layer.
 */
export interface ViewerTarget {
  pageStart: number;
  pageEnd: number;
  quote?: string;
}

interface State {
  currentPage: number;
  totalPages: number;
  scale: number;
  activeTarget: ViewerTarget | null;
  // Increments on every jump, so clicking the same citation again jumps again.
  jumpId: number;
  targetPageRequest: number | null;
  searchQuery: string;
  setCurrentPage: (p: number) => void;
  setTotalPages: (n: number) => void;
  setScale: (n: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  jumpTo: (target: ViewerTarget) => void;
  clearTargetPageRequest: () => void;
  setSearchQuery: (q: string) => void;
  resetViewer: () => void;
}

export const useDocumentViewerStore = create<State>((set) => ({
  currentPage: 1,
  totalPages: 1,
  scale: 1.15,
  activeTarget: null,
  jumpId: 0,
  targetPageRequest: null,
  searchQuery: '',
  setCurrentPage: (currentPage) => set({ currentPage }),
  setTotalPages: (totalPages) => set({ totalPages }),
  setScale: (scale) => set({ scale: Math.max(0.75, Math.min(scale, 2.5)) }),
  zoomIn: () => set((s) => ({ scale: Math.min(s.scale + 0.15, 2.5) })),
  zoomOut: () => set((s) => ({ scale: Math.max(s.scale - 0.15, 0.75) })),
  jumpTo: (activeTarget) =>
    set((s) => ({
      activeTarget,
      jumpId: s.jumpId + 1,
      targetPageRequest: activeTarget.pageStart,
      currentPage: activeTarget.pageStart,
    })),
  clearTargetPageRequest: () => set({ targetPageRequest: null }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  resetViewer: () =>
    set({
      currentPage: 1,
      totalPages: 1,
      scale: 1.15,
      activeTarget: null,
      targetPageRequest: null,
      searchQuery: '',
    }),
}));
