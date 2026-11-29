'use client';
import { create } from 'zustand';
import type { Citation } from '@/types/chat.types';
interface State {
  currentPage: number;
  totalPages: number;
  scale: number;
  activeCitation: Citation | null;
  targetPageRequest: number | null;
  searchQuery: string;
  setCurrentPage: (p: number) => void;
  setTotalPages: (n: number) => void;
  setScale: (n: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  jumpToCitation: (c: Citation) => void;
  clearTargetPageRequest: () => void;
  setSearchQuery: (q: string) => void;
  resetViewer: () => void;
}
export const useDocumentViewerStore = create<State>((set) => ({
  currentPage: 1,
  totalPages: 1,
  scale: 1.15,
  activeCitation: null,
  targetPageRequest: null,
  searchQuery: '',
  setCurrentPage: (currentPage) => set({ currentPage }),
  setTotalPages: (totalPages) => set({ totalPages }),
  setScale: (scale) => set({ scale: Math.max(0.75, Math.min(scale, 2.5)) }),
  zoomIn: () => set((s) => ({ scale: Math.min(s.scale + 0.15, 2.5) })),
  zoomOut: () => set((s) => ({ scale: Math.max(s.scale - 0.15, 0.75) })),
  jumpToCitation: (activeCitation) =>
    set({
      activeCitation,
      targetPageRequest: activeCitation.pageNumber,
      currentPage: activeCitation.pageNumber,
    }),
  clearTargetPageRequest: () => set({ targetPageRequest: null }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  resetViewer: () =>
    set({
      currentPage: 1,
      totalPages: 1,
      scale: 1.15,
      activeCitation: null,
      targetPageRequest: null,
      searchQuery: '',
    }),
}));
