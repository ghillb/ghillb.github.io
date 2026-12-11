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
  const name = document.createElement("strong");
  const published = document.createElement("time");
  const summary = document.createElement("span");
  name.textContent = post.title;
  summary.textContent = post.description;
  published.dateTime = post.published;
  published.textContent = post.date;
  link.href = post.path;
  link.append(published, name, summary);
  row.append(link);
  archivePosts.append(row);
  postLinks.set(post.id, link);
  activate(link, () => openRoute(post.id));
}

contactsToggle.addEventListener("click", () => showContacts(contactsList.hidden));
siteMark.addEventListener("click", () => showSiteTooltip(siteTooltip.hidden));
window.addEventListener("pointerdown", (event) => {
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

let openIntensity: ((open: boolean) => void) | undefined;

function intensityControl(id: "jet" | "galaxy", change: (level: number) => void) {
  const control = element(`#${id}-control`);
  const toggle = element<HTMLButtonElement>(`#${id}-toggle`);
  const panel = element(`#${id}-panel`);
  const input = element<HTMLInputElement>(`#${id}-intensity`);
  const value = element(`#${id}-level`);

  function position() {
    if (panel.hidden) return;
    const button = toggle.getBoundingClientRect();
    const inset = panel.offsetWidth / 2 + 10;
    const center = Math.max(inset, Math.min(innerWidth - inset, button.left + button.width / 2));
    panel.style.left = (center - button.left) + "px";
    panel.style.setProperty("--bridge", (button.top - flightHud.getBoundingClientRect().top) + "px");
  }

  function show(open: boolean) {
    if (open && openIntensity !== show) {
      openIntensity?.(false);
      openIntensity = show;
    } else if (!open && openIntensity === show) {
      openIntensity = undefined;
    }
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) position();
  }

  function update() {
    const percent = input.value + "%";
    value.textContent = percent;
    input.setAttribute("aria-valuetext", percent);
    input.style.setProperty("--level", percent);
    change(input.valueAsNumber / 50);
  }

  control.addEventListener("pointerenter", (event) => {
    if (flightHud.querySelector(".intensity:focus-visible")) return;
    if (event.pointerType === "mouse") show(true);
  });
  control.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse" && !control.querySelector(":focus-visible")) show(false);
  });
  toggle.addEventListener("focus", () => {
    if (toggle.matches(":focus-visible")) show(true);
  });
  toggle.addEventListener("click", (event) => {
    if (event.detail === 0) {
      show(true);
      input.focus();
    } else {
      const mouse = event instanceof PointerEvent && event.pointerType === "mouse";
      show(mouse || panel.hidden);
    }
  });
  control.addEventListener("focusout", (event) => {
    if (!(event.relatedTarget instanceof Node && control.contains(event.relatedTarget))) show(false);
  });
  window.addEventListener("pointerdown", (event) => {
    if (!panel.hidden && event.target instanceof Node && !control.contains(event.target)) show(false);
  });
  window.addEventListener("resize", position);
  input.addEventListener("input", update);
  return {
    update,
    dismiss() {
      if (panel.hidden) return false;
      if (control.contains(document.activeElement)) toggle.focus();
      show(false);
      return true;
    },
  };
}

// Both sliders reproduce the original brightness at their midpoint.
const jets = intensityControl("jet", (level) => field?.setJetIntensity(level));
const galaxy = intensityControl("galaxy", (level) => field?.setGalaxyIntensity(level ** 2));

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
  if (galaxy.dismiss() || jets.dismiss()) return;
  if (!siteTooltip.hidden) {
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
    jets.update();
    galaxy.update();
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
