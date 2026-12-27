"use client";

import * as React from "react";

/**
 * Opens a page's "add" form when the address ends in `?new=1` (the mobile "+" sheet links
 * there), then drops the flag so going back or refreshing does not open it again.
 */
export function useOpenOnNew(allowed: boolean, open: () => void) {
  const openRef = React.useRef(open);
  React.useEffect(() => {
    openRef.current = open;
  });
  React.useEffect(() => {
    if (!allowed) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("new") !== "1") return;
    url.searchParams.delete("new");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    openRef.current();
  }, [allowed]);
}
