import React, { useState } from "react";
import { Alert, Image, View } from "react-native";
import { AppText } from "@/components/ui/AppText";
import { PressableScale } from "@/components/ui/PressableScale";
import { Card } from "@/components/ui/Screen";
import { color, radius, space } from "@/design/tokens";
import { HINT_WORDS } from "@/lib/photoCheck";
import {
  dropPage,
  readPage,
  savePage,
  type ReceivingDraft,
} from "@/lib/receivingDraft";
import {
  MAX_PAGES,
  pageBlock,
  priceNote,
  type ReceivingFigures,
} from "@/lib/receivingRequest";
import type { Change } from "./CountStep";
import { Chip, Field, ThumbButton } from "./controls";
import { PaperCamera } from "./PaperCamera";

export function PaperStep({
  draft,
  figures,
  change,
}: {
  draft: ReceivingDraft;
  figures: ReceivingFigures;
  change: Change;
}) {
  const [camera, setCamera] = useState(false);
  const [typing, setTyping] = useState(
    draft.invoiceQty != null || draft.priceText !== "",
  );

  const price = priceNote(draft, figures);

  const removePage = (key: string, index: number) =>
    Alert.alert(`Remove page ${index + 1}?`, undefined, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => {
          change((d) => ({ pages: d.pages.filter((p) => p.key !== key) }));
          dropPage(key);
        },
      },
    ]);

  return (
    <>
      <Card style={{ gap: space.md }}>
        <AppText variant="footnote" tone="secondary">
          {draft.pages.length
            ? `${draft.pages.length} ${draft.pages.length === 1 ? "page" : "pages"}. Check that none is missing.`
            : draft.pagesSent
              ? `${draft.pagesSent} ${draft.pagesSent === 1 ? "page was" : "pages were"} already handed over to be sent.`
              : "Photograph every page. No paper with the truck? Go on without it."}
        </AppText>
        {draft.pages.length ? (
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}
          >
            {draft.pages.map((page, i) => (
              <PageThumb
                key={page.key}
                pageKey={page.key}
                number={i + 1}
                warning={page.hints.length > 0}
                hint={page.hints[0] ? HINT_WORDS[page.hints[0]] : null}
                onPress={() => removePage(page.key, i)}
              />
            ))}
          </View>
        ) : null}
        <ThumbButton
          primary={!draft.pages.length && !draft.pagesSent}
          disabled={draft.pages.length >= MAX_PAGES}
          label={draft.pages.length ? "Add a page" : "Photograph the invoice"}
          onPress={() => setCamera(true)}
        />
      </Card>

      {typing ? (
        <Card style={{ gap: space.md }}>
          <Field
            label={
              figures.startBottles
                ? "Bottles billed for the whole order"
                : "Bottles billed"
            }
            value={draft.invoiceQty == null ? "" : String(draft.invoiceQty)}
            onChangeText={(t) => {
              const digits = t.replace(/\D/g, "").slice(0, 5);
              change(() => ({
                invoiceQty: digits === "" ? null : Number(digits),
              }));
            }}
            keyboardType="number-pad"
          />
          <Field
            label="Price per bottle"
            value={draft.priceText}
            onChangeText={(priceText) => change(() => ({ priceText }))}
            keyboardType="decimal-pad"
          />
          <AppText
            variant="footnote"
            tone={price.tone}
            accessibilityLiveRegion="polite"
          >
            {price.text}
          </AppText>
          {draft.priceText ? (
            <>
              <Field
                label="Currency printed on the invoice"
                placeholder="TRY"
                value={draft.currency}
                onChangeText={(t) =>
                  change(() => ({
                    currency: t.replace(/[^a-z]/gi, "").toUpperCase(),
                  }))
                }
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={3}
              />
              {figures.poCurrency && draft.currency !== figures.poCurrency ? (
                <View style={{ flexDirection: "row" }}>
                  <Chip
                    label={`It says ${figures.poCurrency}`}
                    selected={false}
                    onPress={() =>
                      change(() => ({ currency: figures.poCurrency! }))
                    }
                  />
                </View>
              ) : null}
            </>
          ) : null}
          {figures.priceDiffers ||
          (draft.priceText && figures.poUnitPrice == null) ? (
            <Field
              label={
                figures.priceDiffers
                  ? "Why you accept this price"
                  : "If it differs from the agreed one, why you accept it"
              }
              value={draft.overrideReason}
              onChangeText={(overrideReason) =>
                change(() => ({ overrideReason }))
              }
              maxLength={300}
            />
          ) : null}
        </Card>
      ) : (
        <ThumbButton
          label="Type the billed bottles and price"
          onPress={() => setTyping(true)}
        />
      )}

      {camera ? (
        <PaperCamera
          pageNumber={draft.pages.length + 1}
          onClose={() => setCamera(false)}
          onKeep={(page) => {
            const blocked = pageBlock(draft, page.base64.length);
            if (blocked) return blocked;
            try {
              const key = savePage(page.base64);
              change((d) => ({
                pages: [
                  ...d.pages,
                  { key, hints: page.hints, size: page.base64.length },
                ],
              }));
              return null;
            } catch {
              return "This phone has no room left for the photo.";
            }
          }}
        />
      ) : null}
    </>
  );
}

function PageThumb({
  pageKey,
  number,
  warning,
  hint,
  onPress,
}: {
  pageKey: string;
  number: number;
  warning: boolean;
  hint: string | null;
  onPress: () => void;
}) {
  const uri = React.useMemo(
    () => `data:image/jpeg;base64,${readPage(pageKey) ?? ""}`,
    [pageKey],
  );
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Page ${number}. ${hint ?? ""} Tap to remove.`}
      style={{ alignItems: "center", gap: space.xs }}
    >
      <Image
        source={{ uri }}
        resizeMode="cover"
        style={{
          width: 84,
          height: 112,
          borderRadius: radius.control,
          borderWidth: 2,
          borderColor: warning ? color.warning : color.hairline,
          backgroundColor: color.fill,
        }}
      />
      <AppText variant="caption" tone={warning ? "warning" : "tertiary"}>
        {warning ? `Page ${number}, look` : `Page ${number}`}
      </AppText>
    </PressableScale>
  );
}
