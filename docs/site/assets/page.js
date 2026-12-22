// Runs before the page is drawn, so a saved theme doesn't flash.
const saved = (() => {
  try {
    return localStorage.getItem("theme");
  } catch {
    return null;
  }
})();
const root = document.documentElement;
if (saved === "light" || saved === "dark") root.dataset.theme = saved;

document.addEventListener("DOMContentLoaded", () => {
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const button = document.getElementById("theme");
  const isDark = () => (root.dataset.theme ? root.dataset.theme === "dark" : dark.matches);
  const label = () => {
    const word = document.createElement("span");
    word.className = "word";
    word.textContent = " theme";
    button.replaceChildren(isDark() ? "Light" : "Dark", word);
  };
  button.hidden = false;
  label();
  dark.addEventListener("change", label);
  button.addEventListener("click", () => {
    root.dataset.theme = isDark() ? "light" : "dark";
    try {
      localStorage.setItem("theme", root.dataset.theme);
    } catch {}
    label();
  });

  // Copy buttons, and a spoken confirmation.
  const said = document.createElement("p");
  said.className = "sr";
  said.setAttribute("role", "status");
  document.body.append(said);
  for (const box of document.querySelectorAll(".code")) {
    const pre = box.querySelector("pre");
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "copy";
    copy.textContent = "Copy";
    copy.setAttribute("aria-label", `Copy. ${pre.getAttribute("aria-label")}`);
    copy.addEventListener("click", async () => {
      let done = true;
      try {
        await navigator.clipboard.writeText(pre.textContent);
      } catch {
        done = false;
      }
      copy.textContent = said.textContent = done ? "Copied" : "Couldn't copy";
      setTimeout(() => {
        copy.textContent = "Copy";
        said.textContent = "";
      }, 2000);
    });
    box.append(copy);
  }

  // On a phone the menu starts closed, and closes again once used.
  const menu = document.getElementById("menu");
  const narrow = matchMedia("(max-width: 860px)");
  const fit = () => (menu.open = !narrow.matches);
  fit();
  narrow.addEventListener("change", fit);
  menu.addEventListener("click", (e) => {
    if (narrow.matches && e.target.closest("a")) menu.open = false;
  });

  // Mark where the reader is.
  const links = new Map([...menu.querySelectorAll("a")].map((a) => [a.hash.slice(1), a]));
  const headings = [...links.keys()].map((id) => document.getElementById(id));
  let current = null;
  let waiting = false;
  const mark = () => {
    waiting = false;
    const atEnd = innerHeight + scrollY >= document.body.scrollHeight - 2;
    const passed = headings.filter((h) => h.getBoundingClientRect().top < 120);
    const now = links.get((atEnd ? headings.at(-1) : passed.at(-1))?.id) ?? null;
    if (now === current) return;
    current?.removeAttribute("aria-current");
    now?.setAttribute("aria-current", "true");
    current = now;
    if (now && !narrow.matches) {
      const box = menu.parentElement;
      const top = now.offsetTop;
      if (top < box.scrollTop + 40 || top > box.scrollTop + box.clientHeight - 60) box.scrollTop = top - box.clientHeight / 2;
    }
  };
  addEventListener(
    "scroll",
    () => {
      if (!waiting) requestAnimationFrame(mark);
      waiting = true;
    },
    { passive: true },
  );
  mark();
});
