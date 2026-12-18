import { useEffect, useState } from "react";
import { router } from "@inertiajs/react";

/**
 * The open tab, kept in the URL hash (#where, #why) so a link or a reload lands on the same tab.
 * `aliases` maps other hashes (an old anchor such as #elements) to the tab that holds them.
 */
export function useHashTab(tabs: string[], aliases: Record<string, string> = {}) {
  const read = () => {
    const h = typeof window === "undefined" ? "" : window.location.hash.slice(1);
    const t = aliases[h] ?? h;
    return tabs.includes(t) ? t : tabs[0];
  };
  const [tab, setTab] = useState(read);
  useEffect(() => {
    const on = () => setTab(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs.join()]);
  // A form posted on a tab redirects back without the hash: put it back so a reload stays on the tab.
  useEffect(
    () => {
      const path = window.location.pathname;
      const restore = () => {
        if (window.location.pathname === path && tab !== tabs[0] && tabs.includes(tab) && !window.location.hash) {
          const url = new URL(window.location.href);
          url.hash = tab;
          history.replaceState(history.state, "", url);
        }
      };
      // Inertia doesn't fire "navigate" when a save redirects back to the same address, so also catch the end of every visit.
      const offs = [router.on("navigate", restore), router.on("finish", restore)];
      return () => offs.forEach((off) => off());
    }, // eslint-disable-next-line react-hooks/exhaustive-deps
    [tab, tabs.join()],
  );
  const pick = (t: string) => {
    setTab(t);
    const url = new URL(window.location.href);
    url.hash = t === tabs[0] ? "" : t;
    history.replaceState(history.state, "", url);
  };
  return [tabs.includes(tab) ? tab : tabs[0], pick] as const;
}
