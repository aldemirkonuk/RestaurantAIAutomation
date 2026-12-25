import { FadeInDown } from "react-native-reanimated";
import { duration, ease } from "./motion";

/**
 * Entrances. Reanimated drops these by itself when the phone asks for reduced
 * motion (`ReduceMotion.System` is its default), so no caller has to check.
 */

/** Settles in from 8pt below; later siblings follow, never more than 200ms behind. */
export const rise = (index = 0) =>
  FadeInDown.duration(duration.slow)
    .delay(Math.min(index * 40, 200))
    .easing(ease)
    .withInitialValues({ transform: [{ translateY: 8 }] });
