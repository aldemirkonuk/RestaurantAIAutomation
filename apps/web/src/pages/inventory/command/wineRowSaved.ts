/**
 * The gateway saved the wine and refused only its opening stock: a 422 that
 * names the row it made (inventory.service `addedWithoutItsStock`). Its own
 * sentence says what was and was not written, so nothing is added to it.
 */
export function wineRowSaved(e: unknown): boolean {
  const res = (e as { response?: { status?: unknown; data?: { existingId?: unknown } } } | null)?.response;
  const id = res?.data?.existingId;
  return res?.status === 422 && typeof id === 'string' && id !== '';
}
