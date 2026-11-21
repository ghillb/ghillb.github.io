import "@fontsource-variable/space-grotesk";
import "./style.css";
import { archive, type OrbitEntry } from "./archive";
import type { createField } from "./field";

function element<T extends HTMLElement>(selector: string) {
  const match = document.querySelector<T>(selector);
  if (!match) throw new Error(`Missing orbit element ${selector}`);
  return match;
}

const observatory = element(".observatory");
const scene = element("#scene");
const targets = element("#targets");
const index = element("#archive-index");
const indexList = element("#index-list");
const indexToggle = element<HTMLButtonElement>("#index-toggle");
const motion = element<HTMLButtonElement>("#motion");
const motionLabel = element("#motion-label");
const reset = element<HTMLButtonElement>("#reset");
const hint = element("#flight-hint");
const dialog = element<HTMLDialogElement>("#entry");
const dialogClose = element<HTMLButtonElement>("#entry-close");
const kind = element("#entry-kind");
const date = element("#entry-date");
const title = element("#entry-title");
const text = element("#entry-text");
const scroller = element("#entry-scroll");
const sourceLink = element<HTMLAnchorElement>("#entry-link");
const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
const targetButtons = new Map<string, HTMLButtonElement>();
let field: ReturnType<typeof createField> | undefined;
let paused = motionPreference.matches;
let available = false;
let generation = 0;
let renderedId: string | undefined;
let opener: HTMLButtonElement | undefined;

function showIndex(open: boolean) {
  index.hidden = !open;
  indexToggle.setAttribute("aria-expanded", String(open));
}

function setAvailability(next: boolean) {
  available = next;
  observatory.classList.toggle("is-interactive", next);
  motion.hidden = !next;
  reset.hidden = !next;
  hint.hidden = !next;
  if (!next) showIndex(true);
}

function updateMotion() {
  motion.dataset.paused = String(paused);
  motionLabel.textContent = paused ? "Play" : "Pause";
  motion.setAttribute("aria-label", paused ? "Play orbital motion" : "Pause orbital motion");
  field?.setPaused(paused || dialog.open);
}

function addTarget(entry: OrbitEntry) {
  const target = document.createElement("button");
  target.type = "button";
  target.className = "target";
  target.setAttribute("aria-label", `Open ${entry.name} ${entry.kind.toLowerCase()}`);
  target.setAttribute("aria-haspopup", "dialog");
  target.hidden = true;
  const label = document.createElement("span");
  label.className = "target-label";
  label.textContent = entry.name;
  target.append(label);
  targetButtons.set(entry.id, target);
  targets.append(target);

  const listItem = document.createElement("li");
  const item = document.createElement("button");
  item.type = "button";
  item.setAttribute("aria-haspopup", "dialog");
  const dot = document.createElement("span");
  dot.className = "index-dot";
  dot.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.textContent = entry.name;
  const type = document.createElement("small");
  type.textContent = entry.kind;
  item.append(dot, name, type);
  listItem.append(item);
  indexList.append(listItem);

  for (const button of [target, item]) {
    button.addEventListener("click", () => {
      opener = button === item ? indexToggle : target;
      showIndex(false);
      const state = { ...history.state, orbitEntry: entry.id };
      if (history.state?.orbitEntry && history.state.orbitEntry === location.hash.slice(1)) {
        history.replaceState(state, "", `#${entry.id}`);
      } else {
        history.pushState(state, "", `#${entry.id}`);
      }
      void syncEntry();
    });
    button.addEventListener("pointerenter", () => field?.highlight(entry.id));
    button.addEventListener("pointerleave", () => field?.highlight(null));
    button.addEventListener("focus", () => field?.highlight(entry.id));
    button.addEventListener("blur", () => field?.highlight(null));
  }
}

for (const entry of archive) addTarget(entry);

indexToggle.addEventListener("click", () => showIndex(index.hidden));
motion.addEventListener("click", () => {
  paused = !paused;
  updateMotion();
});
reset.addEventListener("click", () => field?.reset());
motionPreference.addEventListener("change", (event) => {
  paused = event.matches;
  updateMotion();
});

async function syncEntry() {
  const key = location.hash.slice(1);
  const entry = archive.find(({ id }) => id === key);
  const call = ++generation;

  if (!entry) {
    renderedId = undefined;
    if (dialog.open) {
      dialog.close();
      if (!available) showIndex(true);
      const focus = available && opener && !opener.hidden ? opener : indexToggle;
      focus.focus();
    }
    opener = undefined;
    field?.highlight(null);
    updateMotion();
    return;
  }

  if (entry.id === renderedId && dialog.open) return;
  const [{ marked }, { default: DOMPurify }] = await Promise.all([import("marked"), import("dompurify")]);
  if (call !== generation) return;

  renderedId = entry.id;
  kind.textContent = entry.kind;
  date.textContent = entry.date ?? "";
  date.hidden = !entry.date;
  title.textContent = entry.title;
  text.replaceChildren(DOMPurify.sanitize(marked.parse(entry.body, { async: false, gfm: true }), {
    RETURN_DOM_FRAGMENT: true,
  }));
  sourceLink.hidden = !entry.source;
  if (entry.source) {
    sourceLink.href = entry.source;
    sourceLink.textContent = "View source on GitHub";
  } else {
    sourceLink.removeAttribute("href");
  }

  showIndex(false);
  if (!dialog.open) dialog.showModal();
  scroller.scrollTop = 0;
  document.title = `${entry.name} — Gero Hillebrandt`;
  updateMotion();
  field?.highlight(entry.id);
}

function closeEntry() {
  if (history.state?.orbitEntry === location.hash.slice(1)) {
    history.back();
  } else {
    history.replaceState(history.state, "", location.pathname + location.search);
    void routeChanged();
  }
}

function routeChanged() {
  if (!location.hash) document.title = "Gero Hillebrandt — Orbit Archive";
  return syncEntry();
}

dialogClose.addEventListener("click", closeEntry);
dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeEntry(); });
dialog.addEventListener("click", (event) => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
    closeEntry();
  }
});
window.addEventListener("popstate", () => { void routeChanged(); });
window.addEventListener("hashchange", () => { void routeChanged(); });
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !dialog.open && !index.hidden) {
    showIndex(false);
    indexToggle.focus();
  }
});

async function initialize() {
  try {
    const { createField } = await import("./field");
    field = createField(scene, { targets: targetButtons, paused: paused || dialog.open, onAvailability: setAvailability });
    setAvailability(true);
    if (renderedId) field.highlight(renderedId);
  } catch (error) {
    setAvailability(false);
    if (import.meta.env.DEV) console.warn("The orbit could not start.", error);
  }
  updateMotion();
}

updateMotion();
void routeChanged();
void initialize();

if (import.meta.hot) import.meta.hot.dispose(() => field?.dispose());
