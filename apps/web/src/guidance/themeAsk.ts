import { create } from 'zustand'

/**
 * The one-time theme question, asked in the strip above the page instead of in
 * a dialog over it. The dialog's owner says when the question is `due`; the
 * strip puts it; only "Choose" sets `wanted`, which opens the dialog.
 */
export const useThemeAsk = create<{
  due: boolean
  wanted: boolean
  setDue: (due: boolean) => void
  choose: () => void
  /** Not now: nothing is saved, and the next load asks again. */
  later: () => void
}>()((set) => ({
  due: false,
  wanted: false,
  setDue: (due) => set({ due }),
  choose: () => set({ wanted: true }),
  later: () => set({ due: false, wanted: false }),
}))
