import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Text from "~/components/Text";
import Time from "~/components/Time";
import { post } from "../api";
import Markdown from "./Markdown";

type Question = {
  id: string;
  threadId: string | null;
  userName: string;
  question: string;
  answerPreview: string;
  answeredFromWiki: boolean;
  detailed: boolean;
  costUsd: number;
  rating: "up" | "down" | null;
  createdAt: string;
};

type Suggestion = {
  id: string;
  kind: "write" | "amend";
  title: string;
  documentTitle: string | null;
  reason: string;
  askedCount: number;
};

type Data = {
  summary: {
    totals: {
      questions: number;
      people: number;
      notFromWiki: number;
      detailed: number;
      costUsd: number;
    };
    people: {
      userId: string;
      userName: string;
      questions: number;
      costUsd: number;
    }[];
    docs: { id: string; title: string; url: string; uses: number }[];
  };
  questions: Question[];
  suggestions: Suggestion[];
  connection?: { createdAt: string; lastUsedAt: string | null };
};

type Conversation = {
  title: string;
  messages: { role: string; text: string }[];
};

const usd = (value: number) =>
  value < 0.01 && value > 0 ? "<$0.01" : `$${value.toFixed(2)}`;

function Insights() {
  const { t } = useTranslation();
  const [days, setDays] = React.useState(30);
  const [gapsOnly, setGapsOnly] = React.useState(false);
  const [data, setData] = React.useState<Data>();
  const [busy, setBusy] = React.useState(false);
  const [openId, setOpenId] = React.useState<string>();
  const [conversation, setConversation] = React.useState<Conversation>();
  const [link, setLink] = React.useState<string>();

  const load = React.useCallback(async () => {
    setData(await post<Data>("insights", { days, notFromWiki: gapsOnly }));
  }, [days, gapsOnly]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const openQuestion = async (question: Question) => {
    if (openId === question.id) {
      setOpenId(undefined);
      return;
    }
    setOpenId(question.id);
    setConversation(undefined);
    if (question.threadId) {
      setConversation(
        await post<Conversation>("insights.conversation", {
          threadId: question.threadId,
        })
      );
    }
  };

  const suggest = async () => {
    setBusy(true);
    try {
      await post("insights.suggest", { days });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const resolve = async (id: string, status: "done" | "dismissed") => {
    await post("insights.suggestion", { id, status });
    await load();
  };

  const createLink = async () => {
    const result = await post<{ url: string }>("connection.create");
    setLink(result.url);
    await load();
  };

  const revokeLink = async () => {
    await post("connection.revoke");
    setLink(undefined);
    await load();
  };

  if (!data) {
    return null;
  }
  const { totals, people, docs } = data.summary;

  return (
    <Flex column gap={20} style={{ padding: "4px 16px 24px" }}>
      <Flex gap={6} wrap>
        {[7, 30, 90].map((value) => (
          <Chip
            key={value}
            $active={days === value}
            onClick={() => setDays(value)}
          >
            {t("{{ count }} days", { count: value })}
          </Chip>
        ))}
      </Flex>

      <Grid>
        <Stat label={t("Questions")} value={totals.questions} />
        <Stat label={t("People")} value={totals.people} />
        <Stat label={t("Not in the wiki")} value={totals.notFromWiki} />
        <Stat label={t("Estimated cost")} value={usd(totals.costUsd)} />
      </Grid>

      <Section title={t("By person")}>
        {people.map((person) => (
          <Line key={person.userId}>
            <span>{person.userName}</span>
            <Text type="secondary" size="small">
              {person.questions} · {usd(person.costUsd)}
            </Text>
          </Line>
        ))}
      </Section>

      <Section
        title={t("Articles to write or amend")}
        action={
          <Button neutral onClick={() => void suggest()} disabled={busy}>
            {busy ? `${t("Working")}…` : t("Suggest")}
          </Button>
        }
      >
        {data.suggestions.length === 0 && (
          <Text type="secondary" size="small">
            {t(
              "Press Suggest to review recent questions for gaps in the wiki."
            )}
          </Text>
        )}
        {data.suggestions.map((suggestion) => (
          <Card key={suggestion.id}>
            <Text weight="bold" size="small">
              {suggestion.kind === "amend" ? t("Amend") : t("Write")}:{" "}
              {suggestion.documentTitle ?? suggestion.title}
            </Text>
            <Text type="secondary" size="small">
              {suggestion.reason}
            </Text>
            <Flex gap={6}>
              <Chip onClick={() => void resolve(suggestion.id, "done")}>
                {t("Done")}
              </Chip>
              <Chip onClick={() => void resolve(suggestion.id, "dismissed")}>
                {t("Dismiss")}
              </Chip>
            </Flex>
          </Card>
        ))}
      </Section>

      <Section
        title={t("Questions")}
        action={
          <Chip $active={gapsOnly} onClick={() => setGapsOnly(!gapsOnly)}>
            {t("Not in the wiki")}
          </Chip>
        }
      >
        {data.questions.map((question) => (
          <Card key={question.id}>
            <QuestionButton onClick={() => void openQuestion(question)}>
              <Text size="small" weight="bold">
                {question.question}
              </Text>
              <Text type="tertiary" size="xsmall">
                {question.userName} ·{" "}
                <Time dateTime={question.createdAt} addSuffix /> ·{" "}
                {usd(question.costUsd)}
                {question.detailed ? ` · ${t("detailed")}` : ""}
                {!question.answeredFromWiki ? ` · ${t("not in the wiki")}` : ""}
                {question.rating === "down"
                  ? ` · ${t("marked unhelpful")}`
                  : ""}
              </Text>
            </QuestionButton>
            {openId === question.id && (
              <Flex column gap={8}>
                {(
                  conversation?.messages ?? [
                    { role: "assistant", text: question.answerPreview },
                  ]
                ).map((message, index) =>
                  message.role === "user" ? (
                    <Text
                      key={index}
                      type="secondary"
                      size="small"
                      weight="bold"
                    >
                      {message.text}
                    </Text>
                  ) : (
                    <Markdown key={index}>{message.text || "…"}</Markdown>
                  )
                )}
              </Flex>
            )}
          </Card>
        ))}
      </Section>

      <Section title={t("Most used documents")}>
        {docs.map((doc) => (
          <Line key={doc.id}>
            <a href={doc.url} target="_blank" rel="noopener noreferrer">
              {doc.title}
            </a>
            <Text type="secondary" size="small">
              {doc.uses}
            </Text>
          </Line>
        ))}
      </Section>

      <Section title={t("Review with Claude")}>
        <Text type="secondary" size="small">
          {t(
            "Create a private link and add it to Claude as a custom connector. Claude can then read what agents asked and the answers they got. It cannot change anything."
          )}
        </Text>
        {link && (
          <Card>
            <Text size="small" weight="bold">
              {t("Copy this link now. It is shown only once.")}
            </Text>
            <LinkBox
              readOnly
              value={link}
              onFocus={(event) => event.target.select()}
            />
            <Flex>
              <Button
                neutral
                onClick={() => void navigator.clipboard.writeText(link)}
              >
                {t("Copy link")}
              </Button>
            </Flex>
          </Card>
        )}
        {data.connection && !link && (
          <Text type="secondary" size="small">
            {t("A link is active.")}{" "}
            {data.connection.lastUsedAt ? (
              <>
                {t("Last used")}{" "}
                <Time dateTime={data.connection.lastUsedAt} addSuffix />.
              </>
            ) : (
              t("It has not been used yet.")
            )}
          </Text>
        )}
        <Flex gap={8}>
          <Button neutral onClick={() => void createLink()}>
            {data.connection ? t("Replace link") : t("Create link")}
          </Button>
          {data.connection && (
            <Button neutral danger onClick={() => void revokeLink()}>
              {t("Turn off")}
            </Button>
          )}
        </Flex>
      </Section>
    </Flex>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <StatBox>
      <Text type="secondary" size="xsmall">
        {label}
      </Text>
      <StatValue>{value}</StatValue>
    </StatBox>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Flex column gap={8}>
      <Flex align="center" justify="space-between" gap={8}>
        <Text weight="bold" size="small">
          {title}
        </Text>
        {action}
      </Flex>
      {children}
    </Flex>
  );
}

const Grid = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
`;

const StatBox = styled.div`
  border: 1px solid ${s("divider")};
  border-radius: 8px;
  padding: 8px 10px;
`;

const StatValue = styled.div`
  font-size: 20px;
  font-weight: 600;
  color: ${s("text")};
`;

const Line = styled(Flex)`
  justify-content: space-between;
  gap: 8px;
  font-size: 14px;
  color: ${s("text")};

  a {
    color: inherit;
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;

    &:hover {
      text-decoration: underline;
    }
  }
`;

const Card = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid ${s("divider")};
  border-radius: 8px;
  padding: 8px 10px;
`;

const QuestionButton = styled.button`
  display: flex;
  flex-direction: column;
  gap: 2px;
  border: 0;
  padding: 0;
  background: none;
  text-align: start;
  cursor: var(--pointer);
  color: inherit;
`;

const Chip = styled.button<{ $active?: boolean }>`
  border: 1px solid ${s("divider")};
  border-radius: 12px;
  padding: 2px 10px;
  font-size: 13px;
  cursor: var(--pointer);
  color: ${(props) => (props.$active ? s("accentText") : s("textSecondary"))};
  background: ${(props) => (props.$active ? s("accent") : "none")};
`;

const LinkBox = styled.input`
  width: 100%;
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  padding: 4px 8px;
  font-family: ${s("fontFamilyMono")};
  font-size: 12px;
  color: ${s("text")};
  background: ${s("backgroundSecondary")};
`;

export default observer(Insights);
