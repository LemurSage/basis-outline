import { observer } from "mobx-react";
import { GraphIcon, HistoryIcon, PlusIcon, SparklesIcon } from "outline-icons";
import * as React from "react";
import { useTranslation } from "react-i18next";
import styled, { useTheme } from "styled-components";
import { s } from "@shared/styles";
import SidebarLayout from "~/scenes/Document/components/SidebarLayout";
import Flex from "~/components/Flex";
import NudeButton from "~/components/NudeButton";
import Scrollable from "~/components/Scrollable";
import Text from "~/components/Text";
import Tooltip from "~/components/Tooltip";
import useKeyDown from "~/hooks/useKeyDown";
import useStores from "~/hooks/useStores";
import { askBasis } from "../store";
import Composer from "./Composer";
import History from "./History";
import Messages from "./Messages";

const Insights = React.lazy(() => import("./Insights"));

/** Wide enough to read an answer comfortably. */
const COMFORTABLE_WIDTH = 420;

function Sheet() {
  const { t } = useTranslation();
  const { ui } = useStores();
  const theme = useTheme();
  const { view, config } = askBasis;

  React.useEffect(() => {
    void askBasis.load();
    // The right-hand panel defaults to a width meant for comments.
    if (ui.sidebarRightWidth < COMFORTABLE_WIDTH) {
      ui.set({
        sidebarRightWidth: Math.min(COMFORTABLE_WIDTH, theme.sidebarMaxWidth),
      });
    }
  }, [ui, theme.sidebarMaxWidth]);

  useKeyDown("Escape", () => askBasis.setOpen(false));

  const title = (
    <Flex align="center" gap={4} style={{ width: "100%" }}>
      <SparklesIcon />
      <span style={{ flexGrow: 1, textAlign: "start" }}>
        {view === "history"
          ? t("Chats")
          : view === "insights"
            ? t("Insights")
            : t("Ask Basis")}
      </span>
      <Tooltip content={t("New chat")}>
        <HeaderButton
          aria-label={t("New chat")}
          onClick={() => askBasis.newChat()}
        >
          <PlusIcon />
        </HeaderButton>
      </Tooltip>
      <Tooltip content={t("Chats")}>
        <HeaderButton
          aria-label={t("Chats")}
          $active={view === "history"}
          onClick={() =>
            askBasis.setView(view === "history" ? "chat" : "history")
          }
        >
          <HistoryIcon />
        </HeaderButton>
      </Tooltip>
      {config?.insights && (
        <Tooltip content={t("Insights")}>
          <HeaderButton
            aria-label={t("Insights")}
            $active={view === "insights"}
            onClick={() =>
              askBasis.setView(view === "insights" ? "chat" : "insights")
            }
          >
            <GraphIcon />
          </HeaderButton>
        </Tooltip>
      )}
    </Flex>
  );

  let body: React.ReactNode;
  if (config && !config.enabled) {
    body = (
      <Text type="secondary" size="small" style={{ padding: 16 }}>
        {t("Ask Basis isn't set up yet. An admin needs to add the API key.")}
      </Text>
    );
  } else if (view === "history") {
    body = (
      <Scrollable hiddenScrollbars topShadow>
        <History />
      </Scrollable>
    );
  } else if (view === "insights") {
    body = (
      <Scrollable hiddenScrollbars topShadow>
        <React.Suspense fallback={null}>
          <Insights />
        </React.Suspense>
      </Scrollable>
    );
  } else {
    body = (
      <>
        <Scrollable hiddenScrollbars topShadow>
          <Messages />
        </Scrollable>
        <Composer />
      </>
    );
  }

  return (
    <SidebarLayout
      title={title}
      onClose={() => askBasis.setOpen(false)}
      scrollable={false}
    >
      <Body column>{body}</Body>
    </SidebarLayout>
  );
}

const Body = styled(Flex)`
  flex-grow: 1;
  min-height: 0;
  height: 100%;
`;

const HeaderButton = styled(NudeButton)<{ $active?: boolean }>`
  flex-shrink: 0;
  color: ${(props) => (props.$active ? s("text") : s("textTertiary"))};
  background: ${(props) =>
    props.$active ? s("sidebarControlHoverBackground") : "none"};

  &:hover {
    color: ${s("text")};
    background: ${s("sidebarControlHoverBackground")};
  }
`;

export default observer(Sheet);
