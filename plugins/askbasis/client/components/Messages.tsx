import { observer } from "mobx-react";
import {
  CopyIcon,
  DoneIcon,
  GlobeIcon,
  DocumentIcon,
  SparklesIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  WarningIcon,
} from "outline-icons";
import * as React from "react";
import { useTranslation } from "react-i18next";
import styled, { keyframes } from "styled-components";
import { s } from "@shared/styles";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import NudeButton from "~/components/NudeButton";
import Text from "~/components/Text";
import Tooltip from "~/components/Tooltip";
import { imageSrc } from "../images";
import { askBasis } from "../store";
import type { Message, Source, Step } from "../types";
import Markdown from "./Markdown";

function Steps({ steps, live }: { steps: Step[]; live?: boolean }) {
  if (!steps.length) {
    return null;
  }
  return (
    <StepList>
      {steps.map((step, index) => (
        <StepRow key={index} $live={live && index === steps.length - 1}>
          {step.label}
          {step.detail ? <em> {step.detail}</em> : null}
        </StepRow>
      ))}
    </StepList>
  );
}

function Sources({ sources }: { sources: Source[] }) {
  if (!sources.length) {
    return null;
  }
  return (
    <Flex gap={6} wrap>
      {sources.map((source) => (
        <SourceLink
          key={source.url}
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          title={source.title}
        >
          {source.kind === "web" ? (
            <GlobeIcon size={16} />
          ) : (
            <DocumentIcon size={16} />
          )}
          <span>{source.title}</span>
        </SourceLink>
      ))}
    </Flex>
  );
}

const Answer = observer(function Answer_({
  message,
  isLast,
}: {
  message: Message;
  isLast: boolean;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = React.useState(false);
  const chat = askBasis.chat;
  const rating = chat.feedback[message.id];

  const copy = () => {
    void navigator.clipboard.writeText(message.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <AnswerBlock>
      {message.metadata.detailed && (
        <Tag>
          <SparklesIcon size={16} /> {t("Detailed answer")}
        </Tag>
      )}
      <Steps steps={message.steps} />
      {message.text ? (
        <Markdown>{message.text}</Markdown>
      ) : (
        <Text type="secondary" size="small">
          {message.metadata.error ??
            (message.metadata.stopped ? t("Stopped.") : t("No answer."))}
        </Text>
      )}
      {message.metadata.stopped && message.text ? (
        <Text type="tertiary" size="small">
          {t("Stopped.")}
        </Text>
      ) : null}
      <Sources sources={message.sources} />
      <Flex align="center" gap={4} wrap>
        <Tooltip content={copied ? t("Copied") : t("Copy")}>
          <Action onClick={copy} aria-label={t("Copy")}>
            {copied ? <DoneIcon size={20} /> : <CopyIcon size={20} />}
          </Action>
        </Tooltip>
        <Tooltip content={t("Helpful")}>
          <Action
            onClick={() => void askBasis.rate(message.id, "up")}
            $active={rating === "up"}
            aria-label={t("Helpful")}
          >
            <ThumbsUpIcon size={20} />
          </Action>
        </Tooltip>
        <Tooltip content={t("Not helpful")}>
          <Action
            onClick={() => void askBasis.rate(message.id, "down")}
            $active={rating === "down"}
            aria-label={t("Not helpful")}
          >
            <ThumbsDownIcon size={20} />
          </Action>
        </Tooltip>
        {isLast && !message.metadata.detailed && !chat.running && (
          <DetailedButton
            neutral
            borderOnHover
            icon={<SparklesIcon />}
            onClick={() => void askBasis.regenerateDetailed()}
          >
            {t("Give detailed answer")}
          </DetailedButton>
        )}
      </Flex>
    </AnswerBlock>
  );
});

function Question({ message }: { message: Message }) {
  return (
    <QuestionRow>
      <Bubble dir="auto">
        {message.images.length > 0 && (
          <Flex gap={6} wrap>
            {message.images.map((image, index) => (
              <Thumb key={index} src={imageSrc(image)} alt="" />
            ))}
          </Flex>
        )}
        {message.text}
      </Bubble>
    </QuestionRow>
  );
}

function Messages() {
  const { t } = useTranslation();
  const chat = askBasis.chat;
  const endRef = React.useRef<HTMLDivElement>(null);
  const count = chat.messages.length;
  const streamed = chat.streamText.length + chat.streamSteps.length;

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [count, streamed, chat.id]);

  if (!count && !chat.running) {
    return (
      <EmptyState column align="center" justify="center" gap={8}>
        <SparklesIcon size={32} />
        <Text weight="bold">{t("Ask Basis")}</Text>
        <Text type="secondary" size="small" style={{ textAlign: "center" }}>
          {t(
            "Ask about a procedure, a code or a booking rule. Answers come from the wiki."
          )}
        </Text>
      </EmptyState>
    );
  }

  const lastAnswer = [...chat.messages]
    .reverse()
    .find((m) => m.role === "assistant");

  return (
    <List column gap={16}>
      {chat.messages.map((message) =>
        message.role === "user" ? (
          <Question key={message.id} message={message} />
        ) : (
          <Answer
            key={message.id}
            message={message}
            isLast={
              message === lastAnswer && message === chat.messages[count - 1]
            }
          />
        )
      )}
      {chat.running && (
        <AnswerBlock>
          <Steps steps={chat.streamSteps} live={!chat.streamText} />
          {chat.streamText ? (
            <Markdown>{chat.streamText}</Markdown>
          ) : (
            !chat.streamSteps.length && <Thinking>{t("Thinking")}</Thinking>
          )}
        </AnswerBlock>
      )}
      {chat.error && (
        <ErrorRow align="center" gap={6}>
          <WarningIcon size={20} />
          <Text size="small">{chat.error}</Text>
        </ErrorRow>
      )}
      <div ref={endRef} />
    </List>
  );
}

const pulse = keyframes`
  0%, 100% { opacity: 0.45; }
  50% { opacity: 1; }
`;

const List = styled(Flex)`
  padding: 4px 16px 16px;
`;

const EmptyState = styled(Flex)`
  height: 100%;
  padding: 24px;
  color: ${s("textTertiary")};
`;

const QuestionRow = styled.div`
  display: flex;
  justify-content: flex-end;
`;

const Bubble = styled.div`
  max-width: 85%;
  background: ${s("backgroundSecondary")};
  color: ${s("text")};
  border-radius: 12px;
  padding: 8px 12px;
  font-size: 15px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
`;

const Thumb = styled.img`
  width: 72px;
  height: 72px;
  object-fit: cover;
  border-radius: 6px;
  margin-bottom: 6px;
`;

const AnswerBlock = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
`;

const StepList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-inline-start: 2px solid ${s("divider")};
  padding-inline-start: 10px;
`;

const StepRow = styled.div<{ $live?: boolean }>`
  font-size: 13px;
  color: ${s("textTertiary")};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  animation: ${(props) => (props.$live ? pulse : "none")} 1.4s ease-in-out
    infinite;

  em {
    font-style: normal;
    color: ${s("textSecondary")};
  }
`;

const Thinking = styled.div`
  font-size: 13px;
  color: ${s("textTertiary")};
  animation: ${pulse} 1.4s ease-in-out infinite;
`;

const SourceLink = styled.a`
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
  padding: 1px 8px 1px 4px;
  font-size: 13px;
  color: ${s("textSecondary")};
  text-decoration: none;

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  svg {
    flex-shrink: 0;
  }

  &:hover {
    background: ${s("listItemHoverBackground")};
    color: ${s("text")};
  }
`;

const Action = styled(NudeButton)<{ $active?: boolean }>`
  color: ${(props) => (props.$active ? s("accent") : s("textTertiary"))};

  &:hover {
    color: ${s("text")};
    background: ${s("sidebarControlHoverBackground")};
  }
`;

const DetailedButton = styled(Button)`
  margin-inline-start: 4px;
`;

const Tag = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 2px;
  align-self: flex-start;
  font-size: 12px;
  font-weight: 500;
  color: ${s("textSecondary")};
  background: ${s("backgroundSecondary")};
  border-radius: 4px;
  padding: 0 6px 0 2px;
`;

const ErrorRow = styled(Flex)`
  color: ${s("danger")};
`;

export default observer(Messages);
