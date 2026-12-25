import React, { useRef, useState } from "react";
import { Alert, View } from "react-native";
import { CameraView } from "expo-camera";
import { AppText } from "@/components/ui/AppText";
import { color, radius, space } from "@/design/tokens";
import { haptic } from "@/design/haptics";
import { BOTTLE_CODES, scanGate } from "@/lib/scanGate";
import { CameraGate } from "./CameraGate";
import { ThumbButton } from "./controls";

/** One bottle past the camera, one count. An unlike label is asked about. */
export function BottleScanner({
  codes,
  onBottle,
  onClose,
}: {
  codes: string[];
  onBottle: (codes: string[]) => void;
  onClose: () => void;
}) {
  const gate = useRef<ReturnType<typeof scanGate> | null>(null);
  gate.current ??= scanGate(codes);
  const asking = useRef(false);
  const [light, setLight] = useState(false);

  const count = () => {
    haptic.tick();
    onBottle(gate.current!.codes());
  };

  const onRead = (code: string) => {
    if (!code) return;
    const result = gate.current!.read(code, Date.now());
    if (asking.current || result === "same") return;
    if (result === "counted") return count();
    asking.current = true;
    haptic.warn();
    const done = () => {
      asking.current = false;
    };
    Alert.alert(
      "A different label",
      "This barcode is not the one you were counting.",
      [
        { text: "Do not count it", style: "cancel", onPress: done },
        {
          text: "Same wine, count it",
          onPress: () => {
            done();
            gate.current!.accept(code);
            count();
          },
        },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  return (
    <CameraGate
      why="The camera counts bottles by their barcode."
      onCancel={onClose}
    >
      <View style={{ gap: space.sm }}>
        <View
          style={{
            height: 180,
            borderRadius: radius.card,
            overflow: "hidden",
            backgroundColor: color.ink,
          }}
        >
          <CameraView
            style={{ flex: 1 }}
            enableTorch={light}
            barcodeScannerSettings={{ barcodeTypes: [...BOTTLE_CODES] }}
            onBarcodeScanned={({ data }) => onRead(data)}
          />
        </View>
        <AppText variant="caption" tone="tertiary" align="center">
          Show one label, take it away, show the next.
        </AppText>
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <ThumbButton
            flex={1}
            label={light ? "Light off" : "Light on"}
            onPress={() => setLight((on) => !on)}
          />
          <ThumbButton flex={1} label="Stop scanning" onPress={onClose} />
        </View>
      </View>
    </CameraGate>
  );
}
