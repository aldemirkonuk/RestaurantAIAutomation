import React, { useRef, useState } from "react";
import { Image, Modal, View } from "react-native";
import { CameraView } from "expo-camera";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { color, radius, space } from "@/design/tokens";
import { haptic } from "@/design/haptics";
import { HINT_WORDS, isJpeg } from "@/lib/photoCheck";
import { preparePhoto, type PreparedPage } from "@/lib/preparePhoto";
import { CameraGate } from "./CameraGate";
import { ThumbButton } from "./controls";

/**
 * One page at a time: frame it, take it, look at it, keep it or take it again.
 * The hints never block a photo; the person holding the paper decides.
 */
export function PaperCamera({
  pageNumber,
  onKeep,
  onClose,
}: {
  /** The page being taken, from 1. */
  pageNumber: number;
  /** Returns why the page could not be kept, or null when it was. */
  onKeep: (page: PreparedPage) => string | null;
  onClose: () => void;
}) {
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [working, setWorking] = useState(false);
  const [light, setLight] = useState(false);
  const [shot, setShot] = useState<PreparedPage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const take = async () => {
    if (!camera.current || working) return;
    setWorking(true);
    setProblem(null);
    try {
      const photo = await camera.current.takePictureAsync({
        base64: true,
        quality: 0.85,
      });
      if (!photo?.base64) throw new Error("empty photo");
      const page = preparePhoto(photo.base64, photo);
      if (!isJpeg(page.base64)) throw new Error("not a JPEG");
      if (page.hints.length) haptic.warn();
      else haptic.tick();
      setShot(page);
    } catch {
      haptic.warn();
      setProblem("The photo was not taken. Try again.");
    } finally {
      setWorking(false);
    }
  };

  const keep = (then: "next" | "close") => {
    if (!shot) return;
    const refused = onKeep(shot);
    if (refused) {
      haptic.warn();
      return setProblem(refused);
    }
    haptic.confirm();
    setShot(null);
    setProblem(null);
    setReady(false);
    if (then === "close") onClose();
  };

  return (
    <Modal animationType="none" onRequestClose={onClose}>
      <SafeAreaView
        style={{ flex: 1, backgroundColor: color.surface, padding: space.md }}
      >
        <CameraGate
          why="The camera photographs the invoice so it can be read and kept with this order."
          onCancel={onClose}
        >
          <AppText variant="headline" align="center">
            {shot ? `Page ${pageNumber}: can you read it?` : `Page ${pageNumber}`}
          </AppText>
          <View
            style={{
              flex: 1,
              marginVertical: space.md,
              borderRadius: radius.card,
              overflow: "hidden",
              backgroundColor: color.ink,
            }}
          >
            {shot ? (
              <Image
                source={{ uri: `data:image/jpeg;base64,${shot.base64}` }}
                resizeMode="contain"
                accessibilityLabel={`Photo of page ${pageNumber}`}
                style={{ flex: 1 }}
              />
            ) : (
              <>
                <CameraView
                  ref={camera}
                  style={{ flex: 1 }}
                  enableTorch={light}
                  onCameraReady={() => setReady(true)}
                />
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    top: "6%",
                    bottom: "6%",
                    left: "6%",
                    right: "6%",
                    borderWidth: 2,
                    borderColor: color.surface,
                    borderRadius: radius.control,
                  }}
                />
              </>
            )}
          </View>
          <View accessibilityLiveRegion="polite" style={{ gap: space.xs }}>
            {problem ? (
              <AppText variant="bodyMedium" tone="danger" align="center">
                {problem}
              </AppText>
            ) : null}
            {shot ? (
              shot.hints.length ? (
                shot.hints.map((hint) => (
                  <AppText
                    key={hint}
                    variant="bodyMedium"
                    tone="warning"
                    align="center"
                  >
                    {HINT_WORDS[hint]}
                  </AppText>
                ))
              ) : (
                <AppText variant="footnote" tone="secondary" align="center">
                  {shot.checked
                    ? "Check that the totals and small print are sharp."
                    : "This phone could not check the photo. Look at it closely."}
                </AppText>
              )
            ) : (
              <AppText variant="footnote" tone="secondary" align="center">
                Whole page inside the frame, flat, no shadow.
              </AppText>
            )}
          </View>
          <View style={{ gap: space.sm, marginTop: space.md }}>
            {shot ? (
              <>
                <View style={{ flexDirection: "row", gap: space.sm }}>
                  <ThumbButton
                    flex={1}
                    primary={shot.hints.length > 0}
                    label="Take again"
                    onPress={() => {
                      setShot(null);
                      setProblem(null);
                      setReady(false);
                    }}
                  />
                  <ThumbButton
                    flex={1}
                    label="Keep, next page"
                    onPress={() => keep("next")}
                  />
                </View>
                <ThumbButton
                  primary={shot.hints.length === 0}
                  label={
                    shot.hints.length ? "Keep it anyway, done" : "Keep it, done"
                  }
                  onPress={() => keep("close")}
                />
              </>
            ) : (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space.md,
                }}
              >
                <ThumbButton flex={1} label="Close" onPress={onClose} />
                <PressableScale
                  onPress={() => void take()}
                  disabled={!ready || working}
                  accessibilityRole="button"
                  accessibilityLabel="Take the photo"
                  accessibilityState={{ busy: working }}
                  style={{
                    width: 80,
                    height: 80,
                    borderRadius: radius.pill,
                    backgroundColor:
                      !ready || working ? color.fillStrong : color.wine,
                    borderWidth: 5,
                    borderColor: color.wineTintStrong,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {working ? <AppText variant="caption">Wait</AppText> : null}
                </PressableScale>
                <ThumbButton
                  flex={1}
                  label={light ? "Light off" : "Light on"}
                  onPress={() => setLight((on) => !on)}
                />
              </View>
            )}
          </View>
        </CameraGate>
      </SafeAreaView>
    </Modal>
  );
}
