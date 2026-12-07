import { observer } from "mobx-react";
import { ArrowIcon, CloseIcon, GlobeIcon, ImageIcon } from "outline-icons";
import * as React from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import Flex from "~/components/Flex";
import NudeButton from "~/components/NudeButton";
import Tooltip from "~/components/Tooltip";
import { imageSrc, toImage } from "../images";
import { askBasis } from "../store";

const MAX_IMAGES = 4;

function Composer() {
  const { t } = useTranslation();
  const chat = askBasis.chat;
  const draft = askBasis.draft;
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  // Grow with the text, up to a limit.
  React.useEffect(() => {
    const element = textRef.current;
    if (element) {
      element.style.height = "auto";
      element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
    }
  }, [draft.text, chat.id]);

  React.useEffect(() => {
    textRef.current?.focus();
  }, [chat.id]);

  const addFiles = async (files: File[]) => {
    const pictures = files.filter((file) => file.type.startsWith("image/"));
    const images = [...askBasis.draft.images];
    for (const file of pictures) {
      if (images.length >= MAX_IMAGES) {
        break;
      }
      images.push(await toImage(file));
    }
    askBasis.setDraft({ images });
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      void askBasis.send();
    }
  };

  const handlePaste = (event: React.ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files);
    if (files.some((file) => file.type.startsWith("image/"))) {
      event.preventDefault();
      void addFiles(files);
    }
  };

  const canSend =
    !chat.running && (!!draft.text.trim() || !!draft.images.length);

  return (
    <Wrapper>
      <Box>
        {draft.images.length > 0 && (
          <Flex gap={6} wrap>
            {draft.images.map((image, index) => (
              <Preview key={index}>
                <img src={imageSrc(image)} alt="" />
                <Remove
                  size={18}
                  aria-label={t("Remove")}
                  onClick={() =>
                    askBasis.setDraft({
                      images: draft.images.filter((_, i) => i !== index),
                    })
                  }
                >
                  <CloseIcon size={16} />
                </Remove>
              </Preview>
            ))}
          </Flex>
        )}
        <TextArea
          ref={textRef}
          dir="auto"
          rows={1}
          value={draft.text}
          placeholder={t("Ask a question…")}
          onChange={(event) => askBasis.setDraft({ text: event.target.value })}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
        />
        <Flex align="center" gap={4}>
          <Tooltip content={t("Add a picture")}>
            <Tool
              aria-label={t("Add a picture")}
              onClick={() => fileRef.current?.click()}
            >
              <ImageIcon />
            </Tool>
          </Tooltip>
          {askBasis.config?.webSearch && (
            <Tooltip
              content={
                draft.webSearch
                  ? t("Web search is on for this chat")
                  : t("Also search the web")
              }
            >
              <Tool
                aria-label={t("Also search the web")}
                aria-pressed={draft.webSearch}
                $active={draft.webSearch}
                onClick={() =>
                  askBasis.setDraft({ webSearch: !draft.webSearch })
                }
              >
                <GlobeIcon />
              </Tool>
            </Tooltip>
          )}
          <Spacer />
          {chat.running ? (
            <Tooltip content={t("Stop")}>
              <Send aria-label={t("Stop")} onClick={() => void askBasis.stop()}>
                <StopSquare />
              </Send>
            </Tooltip>
          ) : (
            <Tooltip content={t("Send")} shortcut="Enter">
              <Send
                aria-label={t("Send")}
                disabled={!canSend}
                onClick={() => void askBasis.send()}
              >
                <UpArrow />
              </Send>
            </Tooltip>
          )}
        </Flex>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            void addFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
      </Box>
    </Wrapper>
  );
}

const Wrapper = styled.div`
  padding: 8px 12px 12px;
  flex-shrink: 0;
`;

const Box = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid ${s("inputBorder")};
  border-radius: 8px;
  background: ${s("background")};
  padding: 8px;

  &:focus-within {
    border-color: ${s("inputBorderFocused")};
  }
`;

const TextArea = styled.textarea`
  border: 0;
  outline: 0;
  resize: none;
  background: none;
  color: ${s("text")};
  font-family: inherit;
  font-size: 15px;
  line-height: 1.5;
  padding: 2px 4px;
  width: 100%;

  &::placeholder {
    color: ${s("placeholder")};
  }
`;

const Tool = styled(NudeButton)<{ $active?: boolean }>`
  color: ${(props) => (props.$active ? s("accent") : s("textTertiary"))};
  background: ${(props) =>
    props.$active ? s("sidebarControlHoverBackground") : "none"};

  &:hover {
    color: ${(props) => (props.$active ? s("accent") : s("text"))};
    background: ${s("sidebarControlHoverBackground")};
  }
`;

const Spacer = styled.div`
  flex-grow: 1;
`;

const Send = styled(NudeButton)`
  width: 28px;
  height: 28px;
  border-radius: 14px;
  background: ${s("accent")};
  color: ${s("accentText")};
  display: inline-flex;
  align-items: center;
  justify-content: center;

  &:disabled {
    opacity: 0.4;
    cursor: default;
  }
`;

const UpArrow = styled(ArrowIcon)`
  transform: rotate(-90deg);
`;

const StopSquare = styled.span`
  width: 10px;
  height: 10px;
  border-radius: 2px;
  background: currentColor;
`;

const Preview = styled.div`
  position: relative;

  img {
    display: block;
    width: 56px;
    height: 56px;
    object-fit: cover;
    border-radius: 6px;
  }
`;

const Remove = styled(NudeButton)`
  position: absolute;
  top: -6px;
  inset-inline-end: -6px;
  border-radius: 9px;
  background: ${s("text")};
  color: ${s("background")};
  display: inline-flex;
  align-items: center;
  justify-content: center;
`;

export default observer(Composer);
