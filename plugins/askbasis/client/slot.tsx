import * as React from "react";
import useStores from "~/hooks/useStores";
import { askBasis } from "./store";

const Sheet = React.lazy(() => import("./components/Sheet"));

/**
 * Returns the Ask Basis side sheet when it is open, for the layout to show
 * in place of the right-hand panel. Call from an observer component.
 */
export function useAskBasisSheet(): React.ReactNode {
  const { auth } = useStores();
  if (!askBasis.open || !auth.user) {
    return null;
  }
  return (
    <React.Suspense key="ask-basis" fallback={null}>
      <Sheet />
    </React.Suspense>
  );
}
