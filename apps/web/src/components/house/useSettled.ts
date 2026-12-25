/**
 * True once every first read has answered, and it stays true: a page with many
 * registers is drawn in one go instead of pushing itself down read by read.
 * One read that hangs does not hold the others back past `patience`.
 */
import { useEffect, useState } from 'react'

export function useSettled(answered: boolean, patience = 2500): boolean {
  const [settled, setSettled] = useState(answered)
  useEffect(() => {
    if (settled) return
    if (answered) {
      setSettled(true)
      return
    }
    const t = setTimeout(() => setSettled(true), patience)
    return () => clearTimeout(t)
  }, [answered, settled, patience])
  return settled || answered
}
