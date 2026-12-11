import "@fontsource-variable/space-grotesk";
import "./style.css";
import { posts } from "./archive";
import { cometContact, contacts, type Contact } from "./contacts";
import type { createField } from "./field";

function element<T extends HTMLElement>(selector: string) {
  const match = document.querySelector<T>(selector);
  if (!match) throw new Error(`Missing orbit element ${selector}`);
  return match;
}

const observatory = element(".observatory");
const scene = element("#scene");
const targets = element("#targets");
const contactsList = element("#contacts-list");
const contactLinks = element("#contact-links");
const contactsToggle = element<HTMLButtonElement>("#contacts-toggle");
const siteMark = element<HTMLButtonElement>("#site-mark");
const siteTooltip = element("#site-tooltip");
const motion = element<HTMLButtonElement>("#motion");
const reset = element<HTMLButtonElement>("#reset");
const diskStyle = element<HTMLSelectElement>("#disk-style");
const skyStyle = element<HTMLSelectElement>("#sky-style");
const orbiterLensingControl = element("#orbiter-lensing-control");
const orbiterLensing = element<HTMLSelectElement>("#orbiter-lensing");
const jetControl = element("#jet-control");
const jetToggle = element<HTMLButtonElement>("#jet-toggle");
const jetPanel = element("#jet-panel");
const jetIntensity = element<HTMLInputElement>("#jet-intensity");
const jetLevel = element("#jet-level");
const timeDilation = element<HTMLSelectElement>("#time-dilation");
const flightHud = element("#flight-hud");
const dialog = element<HTMLDialogElement>("#entry");
const dialogClose = element<HTMLButtonElement>("#entry-close");
const closeLabel = element("#entry-close-label");
const orbitCrumb = element<HTMLAnchorElement>("#orbit-crumb");
const archiveCrumb = element<HTMLAnchorElement>("#archive-crumb");
const archiveCurrent = element("#archive-current");
const postCrumb = element("#post-crumb");
const date = element("#entry-date");
const title = element("#entry-title");
const standalone = element<HTMLAnchorElement>("#entry-standalone");
const text = element("#entry-text");
const scroller = element("#entry-scroll");
const archivePosts = element("#archive-posts");
const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
const targetsById = new Map<string, HTMLAnchorElement>();
const postLinks = new Map<string, HTMLAnchorElement>();
const homeTitle = document.title;
const homeUrl = location.pathname + location.search;
orbitCrumb.href = homeUrl;
let field: ReturnType<typeof createField> | undefined;
let paused = motionPreference.matches;
let available = false;
let currentRoute = "";
let opener: HTMLElement | undefined;

function showContacts(open: boolean) {
  contactsList.hidden = !open;
  contactsToggle.setAttribute("aria-expanded", String(open));
}

function showSiteTooltip(open: boolean) {
  siteTooltip.hidden = !open;
  siteMark.setAttribute("aria-expanded", String(open));
}

function setAvailability(next: boolean) {
  available = next;
  observatory.classList.toggle("is-interactive", next);
  motion.hidden = !next;
  reset.hidden = !next;
  flightHud.hidden = !next;
  if (!next && !dialog.open) showContacts(true);
}

function updateMotion() {
  const label = paused ? "Play orbital motion" : "Pause orbital motion";
  motion.dataset.paused = String(paused);
  motion.title = label;
  motion.setAttribute("aria-label", label);
  field?.setPaused(paused || dialog.open);
}

function activate(link: HTMLAnchorElement, action: () => void) {
  link.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    action();
  });
}

function addContact(contact: Contact) {
  const target = document.createElement("a");
  target.className = "target";
  target.hidden = true;
  const label = document.createElement("span");
  label.className = "target-label";
  label.textContent = contact.name;
  target.append(label);
  targetsById.set(contact.id, target);
  targets.append(target);

  const listItem = document.createElement("li");
  const item = document.createElement("a");
  const dot = document.createElement("span");
  dot.className = "index-dot";
  dot.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.textContent = contact.name;
  item.append(dot, name);
  listItem.append(item);
  contactLinks.append(listItem);

  for (const link of [target, item]) {
    link.href = contact.href;
    if (contact.id === "archive") {
      link.setAttribute("aria-haspopup", "dialog");
      activate(link, () => {
        opener = link === item ? contactsToggle : target;
        openRoute(contact.id);
      });
    } else {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", contact.id === cometContact.id
        ? `${contact.name} (email)`
        : `${contact.name} (opens in a new tab)`);
    }
    link.addEventListener("pointerenter", () => highlightContact(contact.id));
    link.addEventListener("pointerleave", () => highlightContact(null));
    link.addEventListener("focus", () => highlightContact(contact.id));
    link.addEventListener("blur", () => highlightContact(null));
  }
}

function highlightContact(id: string | null) {
  field?.highlight(dialog.open ? "archive" : id);
}

for (const contact of contacts) addContact(contact);
addContact(cometContact);
for (const post of posts) {
  const row = document.createElement("li");
  const link = document.createElement("a");
  const name = document.createElement("span");
  const published = document.createElement("span");
  name.textContent = post.title;
  published.className = "entry-date";
  published.textContent = post.date;
  link.href = post.path;
  link.append(name, published);
  row.append(link);
  archivePosts.append(row);
  postLinks.set(post.id, link);
  activate(link, () => openRoute(post.id));
}

contactsToggle.addEventListener("click", () => showContacts(contactsList.hidden));
siteMark.addEventListener("click", () => showSiteTooltip(siteTooltip.hidden));
window.addEventListener("pointerdown", (event) => {
  if (!jetPanel.hidden && event.target instanceof Node && !jetControl.contains(event.target)) showJets(false);
  if (!siteTooltip.hidden && event.target instanceof Node
    && !siteMark.contains(event.target) && !siteTooltip.contains(event.target)) showSiteTooltip(false);
});
motion.addEventListener("click", () => {
  paused = !paused;
  updateMotion();
});
reset.addEventListener("click", () => field?.reset());
diskStyle.addEventListener("change", () => {
  if (field) diskStyle.value = field.setDiskStyle(diskStyle.value === "tidal" ? "tidal" : "classic");
});
skyStyle.addEventListener("change", () => {
  skyStyle.value = field?.setSkyStyle(skyStyle.value === "classic" ? "classic" : "crisp") ?? "crisp";
});
orbiterLensing.addEventListener("change", () => {
  if (field) orbiterLensing.value = field.setOrbiterLensing(orbiterLensing.value === "direct" ? "direct" : "lensed");
});

function positionJetPanel() {
  const button = jetToggle.getBoundingClientRect();
  const inset = jetPanel.offsetWidth / 2 + 10;
  const center = Math.max(inset, Math.min(innerWidth - inset, button.left + button.width / 2));
  jetPanel.style.left = (center - button.left) + "px";
  // Keep the slider above all rows when the HUD wraps.
  jetPanel.style.setProperty("--bridge", (button.top - flightHud.getBoundingClientRect().top) + "px");
}

function showJets(open: boolean) {
  jetPanel.hidden = !open;
  jetToggle.setAttribute("aria-expanded", String(open));
  if (open) positionJetPanel();
}

jetControl.addEventListener("pointerenter", (event) => {
  if (event.pointerType === "mouse") showJets(true);
});
jetControl.addEventListener("pointerleave", (event) => {
  if (event.pointerType === "mouse" && !jetControl.querySelector(":focus-visible")) showJets(false);
});
jetToggle.addEventListener("focus", () => {
  if (jetToggle.matches(":focus-visible")) showJets(true);
});
jetToggle.addEventListener("click", (event) => {
  if (event.detail === 0) {
    showJets(true);
    jetIntensity.focus();
  } else {
    const mouse = event instanceof PointerEvent && event.pointerType === "mouse";
    showJets(mouse || jetPanel.hidden);
  }
});
jetControl.addEventListener("focusout", (event) => {
  if (!(event.relatedTarget instanceof Node && jetControl.contains(event.relatedTarget))) showJets(false);
});
window.addEventListener("resize", () => {
  if (!jetPanel.hidden) positionJetPanel();
});

function updateJets() {
  const level = jetIntensity.valueAsNumber;
  const percent = level + "%";
  jetLevel.textContent = percent;
  jetIntensity.setAttribute("aria-valuetext", percent);
  jetIntensity.style.setProperty("--level", percent);
  // Cubic response keeps the original radiance at halfway and reaches 8x at full power.
  field?.setJetIntensity((level / 50) ** 3);
}
jetIntensity.addEventListener("input", updateJets);
timeDilation.addEventListener("change", () => {
  if (field) timeDilation.value = field.setTimeDilation(timeDilation.value === "on" ? "on" : "off");
});
motionPreference.addEventListener("change", (event) => {
  paused = event.matches;
  updateMotion();
});

function knownHistoryDepth() {
  const state = history.state?.orbit;
  return state?.route === currentRoute ? Number(state.depth) || 0 : 0;
}

function openRoute(route: string) {
  history.pushState({ ...history.state, orbit: { route, depth: knownHistoryDepth() + 1 } }, "", `#${route}`);
  routeChanged();
}

function showParent(parent: "orbit" | "archive") {
  const steps = parent === "orbit" && currentRoute !== "archive" ? 2 : 1;
  if (knownHistoryDepth() >= steps) {
    history.go(-steps);
  } else {
    const url = parent === "archive" ? "#archive" : homeUrl;
    history.replaceState({ ...history.state, orbit: null }, "", url);
    routeChanged();
  }
}

function routeChanged() {
  const hash = location.hash.slice(1);
  const post = posts.find(({ id }) => id === hash);
  const route = post ? post.id : hash === "archive" ? "archive" : "orbit";
  if (currentRoute === route) return;
  const previous = currentRoute;
  currentRoute = route;

  if (route === "orbit") {
    document.title = homeTitle;
    if (dialog.open) {
      dialog.close();
      if (!available) showContacts(true);
      const focus = available && opener && !opener.hidden ? opener : contactsToggle;
      focus.focus();
    }
    opener = undefined;
    field?.highlight(null);
    updateMotion();
    return;
  }

  archiveCrumb.hidden = !post;
  archiveCurrent.hidden = !!post;
  archiveCurrent.setAttribute("aria-current", post ? "false" : "page");
  postCrumb.hidden = !post;
  postCrumb.textContent = post?.name ?? "";
  closeLabel.textContent = post ? "Back" : "Close";
  date.textContent = post?.date ?? "";
  date.hidden = !post;
  title.textContent = post?.title ?? "Archives";
  standalone.hidden = !post;
  if (post) standalone.href = post.path;
  archivePosts.hidden = !!post;
  text.hidden = !post;
  text.innerHTML = post?.html ?? "";
  showContacts(false);
  if (!dialog.open) dialog.showModal();
  scroller.scrollTop = 0;
  const focus = post ? title : postLinks.get(previous) ?? title;
  focus.focus({ preventScroll: true });
  document.title = `${post?.name ?? "Archives"} — Gero Hillebrandt`;
  updateMotion();
  highlightContact(null);
}

function backOneLevel() {
  showParent(currentRoute === "archive" ? "orbit" : "archive");
}

activate(orbitCrumb, () => showParent("orbit"));
activate(archiveCrumb, () => showParent("archive"));
dialogClose.addEventListener("click", backOneLevel);
dialog.addEventListener("cancel", (event) => { event.preventDefault(); backOneLevel(); });
dialog.addEventListener("click", (event) => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
    backOneLevel();
  }
});
window.addEventListener("popstate", routeChanged);
window.addEventListener("hashchange", routeChanged);
window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || dialog.open) return;
  if (!jetPanel.hidden) {
    if (jetControl.contains(document.activeElement)) jetToggle.focus();
    showJets(false);
  } else if (!siteTooltip.hidden) {
    showSiteTooltip(false);
  } else if (!contactsList.hidden) {
    showContacts(false);
    contactsToggle.focus();
  }
});

async function initialize() {
  const params = new URLSearchParams(location.search);
  let fallback: string | undefined;
  let webgpu: Awaited<ReturnType<typeof import("./webgpu-optics").createWebGpuOptics>> | undefined;
  try {
    const { createField } = await import("./field");
    if (params.get("renderer") === "webgpu") {
      try {
        const { createWebGpuOptics } = await import("./webgpu-optics");
        webgpu = await createWebGpuOptics(params.get("quality") === "high");
        if (params.get("quality") === "high" && !webgpu.highQuality) {
          fallback = "Standard quality is active because WebGPU is using a software adapter.";
        }
      } catch (error) {
        fallback = "WebGPU unavailable. This run uses WebGL.";
        console.warn(fallback, error);
      }
    }
    field = createField(scene, {
      targets: targetsById, flightHud, paused: paused || dialog.open, webgpu, onAvailability: setAvailability,
      onPlay() {
        paused = false;
        updateMotion();
      },
    });
    if (scene.dataset.diskStyle) diskStyle.value = scene.dataset.diskStyle;
    skyStyle.value = "crisp";
    orbiterLensing.value = scene.dataset.orbiterLensing ?? "lensed";
    updateJets();
    timeDilation.value = field.setTimeDilation(timeDilation.value === "on" ? "on" : "off");
    orbiterLensingControl.hidden = !!webgpu;
    scene.dataset.renderer = webgpu?.kind ?? "webgl";
    scene.dataset.quality = webgpu?.highQuality ? "high" : "standard";
    if (fallback) scene.dataset.rendererFallback = fallback;
    setAvailability(true);
    highlightContact(null);
    if (params.get("benchmark") === "1") {
      const { showBenchmark } = await import("./benchmark");
      showBenchmark(field.benchmark, scene.dataset.renderer, fallback);
    }
  } catch (error) {
    if (!field) webgpu?.dispose();
    setAvailability(false);
    if (import.meta.env.DEV) console.warn("The orbit could not start.", error);
  }
  updateMotion();
}

updateMotion();
routeChanged();
void initialize();

if (import.meta.hot) import.meta.hot.dispose(() => field?.dispose());
