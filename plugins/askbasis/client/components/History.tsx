import { observer } from "mobx-react";
import { EditIcon, TrashIcon } from "outline-icons";
import * as React from "react";
import { useTranslation } from "react-i18next";
import styled, { keyframes } from "styled-components";
import { s } from "@shared/styles";
import Flex from "~/components/Flex";
import InputSearch from "~/components/InputSearch";
import NudeButton from "~/components/NudeButton";
import Text from "~/components/Text";
import Time from "~/components/Time";
import Tooltip from "~/components/Tooltip";
import { askBasis } from "../store";
import type { Thread } from "../types";

const Row = observer(function Row_({ thread }: { thread: Thread }) {
  const { t } = useTranslation();
  const [editing, setEditing] = React.useState(false);
  const [title, setTitle] = React.useState(thread.title);

  const save = () => {
    setEditing(false);
    const next = title.trim();
    if (next && next !== thread.title) {
      void askBasis.rename(thread.id, next);
    } else {
      setTitle(thread.title);
    }
  };

  if (editing) {
    return (
      <Item as="div" $active>
        <RenameInput
          autoFocus
          value={title}
          maxLength={120}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              save();
            }
            if (event.key === "Escape") {
              setTitle(thread.title);
              setEditing(false);
            }
          }}
        />
      </Item>
    );
  }

  return (
    <Item
      $active={thread.id === askBasis.activeId}
      onClick={() => void askBasis.openThread(thread.id)}
    >
      <Flex column style={{ minWidth: 0, flexGrow: 1 }}>
        <Title>{thread.title}</Title>
        <Text type="tertiary" size="xsmall">
          {thread.status === "running" ? (
            <Running>{t("Answering…")}</Running>
          ) : (
            <Time dateTime={thread.updatedAt} addSuffix />
          )}
        </Text>
      </Flex>
      <Actions onClick={(event) => event.stopPropagation()}>
        <Tooltip content={t("Rename")}>
          <NudeButton aria-label={t("Rename")} onClick={() => setEditing(true)}>
            <EditIcon size={20} />
          </NudeButton>
        </Tooltip>
        <Tooltip content={t("Delete")}>
          <NudeButton
            aria-label={t("Delete")}
            onClick={() => void askBasis.remove(thread.id)}
          >
            <TrashIcon size={20} />
          </NudeButton>
        </Tooltip>
      </Actions>
    </Item>
  );
});

function History() {
  const { t } = useTranslation();
  const [query, setQuery] = React.useState("");

  React.useEffect(() => {
    const timer = setTimeout(() => void askBasis.loadThreads(query), 200);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <Flex column gap={8} style={{ padding: "4px 12px 16px" }}>
      <InputSearch
        value={query}
        placeholder={`${t("Search chats")}…`}
        onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
          setQuery(event.target.value)
        }
      />
      {askBasis.threadsLoaded && !askBasis.threads.length ? (
        <Text type="secondary" size="small" style={{ padding: 8 }}>
          {query ? t("No chats match.") : t("Your chats will appear here.")}
        </Text>
      ) : (
        askBasis.threads.map((thread) => (
          <Row key={thread.id} thread={thread} />
        ))
      )}
    </Flex>
  );
}

const pulse = keyframes`
  0%, 100% { opacity: 0.45; }
  50% { opacity: 1; }
`;

const Actions = styled(Flex)`
  flex-shrink: 0;
  gap: 2px;
  opacity: 0;
  color: ${s("textTertiary")};

  button:hover {
    color: ${s("text")};
  }
`;

const Item = styled.button<{ $active?: boolean }>`
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  border-radius: 6px;
  padding: 6px 8px;
  text-align: start;
  cursor: var(--pointer);
  color: ${s("text")};
  background: ${(props) =>
    props.$active ? s("listItemHoverBackground") : "none"};

  &:hover,
  &:focus-within {
    background: ${s("listItemHoverBackground")};

    ${Actions} {
      opacity: 1;
    }
  }
`;

const Title = styled.span`
  font-size: 14px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Running = styled.span`
  animation: ${pulse} 1.4s ease-in-out infinite;
`;

const RenameInput = styled.input`
  flex-grow: 1;
  border: 0;
  outline: 0;
  background: none;
  color: ${s("text")};
  font: inherit;
  font-size: 14px;
  font-weight: 500;
`;

export default observer(History);
