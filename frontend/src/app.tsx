import "@fontsource-variable/inter";
import "./styles.css";
import { createInertiaApp } from "@inertiajs/react";
import { createRoot } from "react-dom/client";
import type { ComponentType } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";

const pages = import.meta.glob<{ default: ComponentType }>("./pages/**/*.tsx");

createInertiaApp({
  title: (title) => {
    // The server puts the app's name (PerfWatch, or the agency's) in the page head.
    const name = document.querySelector<HTMLMetaElement>('meta[name="application-name"]')?.content || "PerfWatch";
    return title ? `${title} · ${name}` : name;
  },
  resolve: async (name) => {
    const page = pages[`./pages/${name}.tsx`];
    if (!page) throw new Error(`Unknown page: ${name}`);
    return (await page()).default;
  },
  setup({ el, App, props }) {
    createRoot(el).render(
      <TooltipProvider delayDuration={150}>
        <App {...props} />
      </TooltipProvider>,
    );
  },
  progress: { color: "var(--s-lcp)", delay: 150 },
});
