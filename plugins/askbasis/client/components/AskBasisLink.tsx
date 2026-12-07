import { observer } from "mobx-react";
import { SparklesIcon } from "outline-icons";
import * as React from "react";
import { useTranslation } from "react-i18next";
import SidebarLink from "~/components/Sidebar/components/SidebarLink";
import { askBasis } from "../store";

/** The "Ask Basis" entry in the left sidebar. Opens the side sheet. */
function AskBasisLink() {
  const { t } = useTranslation();
  return (
    <SidebarLink
      icon={<SparklesIcon />}
      label={t("Ask Basis")}
      active={askBasis.open}
      onClick={(event: React.MouseEvent) => {
        event.preventDefault();
        askBasis.toggle();
      }}
    />
  );
}

export default observer(AskBasisLink);
