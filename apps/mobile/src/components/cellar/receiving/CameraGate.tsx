import React from "react";
import { Linking, View } from "react-native";
import { useCameraPermissions } from "expo-camera";
import { AppText } from "@/components/ui/AppText";
import { space } from "@/design/tokens";
import { ThumbButton } from "./controls";

/** Shows its children once the camera may be used, and says how to allow it. */
export function CameraGate({
  why,
  onCancel,
  children,
}: {
  why: string;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  const [permission, request] = useCameraPermissions();
  if (permission?.granted) return <>{children}</>;
  if (!permission) return null;
  return (
    <View style={{ gap: space.md, padding: space.lg }}>
      <AppText variant="body">{why}</AppText>
      <ThumbButton
        primary
        label={permission.canAskAgain ? "Allow the camera" : "Open settings"}
        onPress={() =>
          permission.canAskAgain ? void request() : void Linking.openSettings()
        }
      />
      <ThumbButton label="Not now" onPress={onCancel} />
    </View>
  );
}
