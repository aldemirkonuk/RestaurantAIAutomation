/**
 * Haptics map: felt only when something finished or was refused, never on a
 * touch. The press itself is answered by the surface (`PressableScale`).
 *
 * tick     a small thing done: a bottle scanned, a photo taken, an undo
 * confirm  an act was accepted
 * warn     an act was refused, or what came back needs a look
 */
import * as Haptics from "expo-haptics";

export const haptic = {
  tick: () => Haptics.selectionAsync().catch(() => {}),
  confirm: () =>
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
      () => {},
    ),
  warn: () =>
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(
      () => {},
    ),
} as const;
