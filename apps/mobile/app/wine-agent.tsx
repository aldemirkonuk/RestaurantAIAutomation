import React, { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { AppText } from "@/components/ui/AppText";
import { Card, Hairline } from "@/components/ui/Screen";
import {
  AuthButton,
  AuthField,
  AuthNotice,
} from "@/components/auth/AuthShell";
import { LinkRow } from "@/components/auth/LinkRow";
import { ModalHeader } from "@/components/auth/ModalHeader";
import { color, space } from "@/design/tokens";
import { statusOf, authErrorMessage } from "@/auth/outcomes";
import {
  askAboutChoice,
  askView,
  newRequestId,
  submitAsk,
  type AskFolio,
  type AskInput,
} from "@/api/ask";

/** Ask the house's books a question. The route keeps its old name for links. */
export default function AskScreen() {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [folio, setFolio] = useState<AskFolio | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The ask whose answer has not arrived. Sent again as it is, never as new.
  const [open, setOpen] = useState<AskInput | null>(null);
  const running = useRef(false);

  const send = async (input: AskInput) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setProblem(null);
    setFolio(null);
    setOpen(input);
    try {
      const next = await submitAsk(input);
      setFolio(next);
      if (next.status !== "pending") setOpen(null);
    } catch (e) {
      const status = statusOf(e);
      if (status === null) {
        setProblem("No answer yet. If your question arrived, it is saved.");
      } else {
        setProblem(authErrorMessage(e));
        if (status < 500) setOpen(null);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const ask = () => {
    const utterance = question.trim();
    if (utterance) void send({ requestId: newRequestId(), utterance });
  };

  const view = folio ? askView(folio) : null;

  return (
    <>
      <ModalHeader title="Ask" />
      <ScrollView
        style={{ backgroundColor: color.surfaceSecondary }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ padding: space.lg, gap: space.md }}
      >
        <AuthField
          label="Your question"
          value={question}
          onChangeText={setQuestion}
          placeholder="How many bottles of Barolo do we have?"
          maxLength={2000}
          editable={!busy}
          returnKeyType="send"
          onSubmitEditing={ask}
        />
        <AuthButton
          label="Ask"
          onPress={ask}
          busy={busy}
          disabled={!question.trim()}
        />
        {problem ? (
          <AuthNotice tone="warning">
            <AppText variant="footnote">{problem}</AppText>
          </AuthNotice>
        ) : null}
        {view && folio ? (
          <Card style={{ gap: space.sm }}>
            <AppText variant="footnote" tone="secondary">
              {folio.utterance}
            </AppText>
            <AppText variant="headline" accessibilityLiveRegion="polite">
              {view.title}
            </AppText>
            {view.line ? <AppText variant="body">{view.line}</AppText> : null}
            {view.records.map((record, i) => (
              <View key={i} style={{ gap: space.xs }}>
                {i > 0 ? <Hairline /> : null}
                {record.map((figure) => (
                  <View
                    key={figure.id}
                    accessible
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      gap: space.md,
                    }}
                  >
                    <AppText variant="footnote" tone="secondary" style={{ flex: 1 }}>
                      {figure.label}
                    </AppText>
                    <AppText variant="bodyMedium" style={{ flexShrink: 1 }}>
                      {figure.value}
                    </AppText>
                  </View>
                ))}
              </View>
            ))}
            {view.choices.map((choice) => (
              <LinkRow
                key={choice.id}
                label={choice.label}
                onPress={() => {
                  const next = askAboutChoice(folio, choice.id);
                  if (next) void send(next);
                }}
              />
            ))}
            {view.asOf ? (
              <AppText variant="caption" tone="tertiary">
                As of {new Date(view.asOf).toLocaleString()}
              </AppText>
            ) : null}
          </Card>
        ) : null}
        {open && !busy ? (
          <AuthButton
            label="Check for the answer"
            variant="secondary"
            onPress={() => void send(open)}
          />
        ) : null}
      </ScrollView>
    </>
  );
}
