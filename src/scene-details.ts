import { MathUtils, Vector3, type Group, type PerspectiveCamera } from "three";
import { remnantMass, totalMass } from "./dynamics";
import type { LabelBounds } from "./label-motion";
import type { OrbiterImage } from "./orbiter-images";
import { shadowToLensSpan, type createOpticalView } from "./optical-view";

const names = ["Primary black hole", "Secondary black hole", "Gero, astronaut"];
const astronautIndex = 2;
const astronautTitle = "Hi, I'm Gero";
const astronautIntro = "I build dev tools, apps, and all kinds of automations.";
const remnantName = "Merger remnant";
const cardId = "scene-details";
const cardMargin = 14;
const cardMaxWidth = 262;
const retainedPercent = Math.round(remnantMass / totalMass * 100);

export function createSceneDetails(host: HTMLElement, signal: AbortSignal, schedule: () => void) {
  const group = document.createElement("div");
  group.className = "scene-inspection";
  const buttons = names.map((name, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "inspection-target";
    if (index === astronautIndex) button.classList.add("astronaut-target");
    button.setAttribute("aria-label", name);
    button.hidden = true;
    group.append(button);
    return button;
  });

  const card = document.createElement("div");
  card.id = cardId;
  card.className = "inspection-readout";
  card.setAttribute("role", "tooltip");
  card.hidden = true;
  const title = document.createElement("h2");
  const emoji = document.createElement("img");
  emoji.src = "/astronaut-emoji.svg";
  emoji.alt = "🧑‍🚀";
  emoji.width = emoji.height = 16;
  const metrics = document.createElement("dl");
  const rows = Array.from({ length: 3 }, () => {
    const row = document.createElement("div");
    const label = document.createElement("dt");
    const value = document.createElement("dd");
    row.append(label, value);
    metrics.append(row);
    return { row, label, value };
  });
  const intro = document.createElement("p");
  intro.textContent = astronautIntro;
  intro.hidden = true;
  card.append(title, metrics, intro);
  group.append(card);
  host.append(group);

  const bounds = { left: 0, top: 0, right: 0, bottom: 0 };
  const anchors = names.map(() => ({ x: 0, y: 0, size: 0 }));
  const astronautCenter = new Vector3();
  const astronautInView = new Vector3();
  let hovered: number | undefined;
  let focused: number | undefined;
  let selected: number | undefined;
  let tapping: { pointerId: number; index: number } | undefined;
  let active: number | undefined;
  let showingRemnant = false;
  let cardHeight = 0;
  let measuredWidth = 0;
  const listen = { signal };

  function dismiss() {
    hovered = focused = selected = undefined;
    tapping = undefined;
    if (active !== undefined) schedule();
  }

  for (const [index, button] of buttons.entries()) {
    button.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "touch") return;
      hovered = index;
      schedule();
    }, listen);
    button.addEventListener("pointerleave", () => {
      if (hovered !== index) return;
      hovered = undefined;
      schedule();
    }, listen);
    button.addEventListener("focus", () => {
      if (!button.matches(":focus-visible")) return;
      focused = index;
      schedule();
    }, listen);
    button.addEventListener("blur", () => {
      if (focused !== index) return;
      focused = undefined;
      schedule();
    }, listen);
    button.addEventListener("click", (event) => {
      if (event.detail !== 0) return;
      selected = index;
      schedule();
    }, listen);
  }

  window.addEventListener("pointerdown", (event) => {
    if (event.target instanceof Node && !group.contains(event.target)) dismiss();
  }, { signal, capture: true });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") dismiss();
  }, listen);
  window.addEventListener("blur", dismiss, listen);

  function changeActive(index: number | undefined) {
    if (active === index) return;
    if (active !== undefined) buttons[active].removeAttribute("aria-describedby");
    active = index;
    card.hidden = index === undefined;
    if (index !== undefined) buttons[index].setAttribute("aria-describedby", cardId);
  }

  function setMetric(index: number, label: string, value: string) {
    const metric = rows[index];
    if (metric.label.textContent !== label) metric.label.textContent = label;
    if (metric.value.textContent !== value) metric.value.textContent = value;
  }

  function positionTarget(index: number, ndcX: number, ndcY: number, diameter: number, visible: boolean, depth: number,
    width: number, height: number) {
    const button = buttons[index];
    const x = (1 + ndcX) * .5 * width;
    const y = (1 - ndcY) * .5 * height;
    const size = Math.max(44, diameter);
    const anchor = anchors[index];
    anchor.x = x;
    anchor.y = y;

    button.hidden = !visible || x < 0 || x > width || y < 0 || y > height;
    anchor.size = button.hidden ? 0 : size;
    if (button.hidden) return;
    button.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    button.style.setProperty("--inspection-size", `${size.toFixed(1)}px`);
    button.style.zIndex = String(depth);
  }

  return {
    dismiss, anchors,
    get readout() { return card.hidden ? undefined : bounds; },
    isAstronaut(target: EventTarget | null) { return target === buttons[astronautIndex]; },
    press(event: PointerEvent) {
      if (event.pointerType === "mouse") return;
      const index = buttons.findIndex((button) => button === event.target);
      if (index !== -1) tapping = { pointerId: event.pointerId, index };
    },
    suppressDrag(event: PointerEvent, distance: number) {
      if (tapping?.pointerId !== event.pointerId) return false;
      if (distance < 8) return true;
      tapping = undefined;
      return false;
    },
    release(event: PointerEvent) {
      if (tapping?.pointerId !== event.pointerId) return;
      if (event.type === "pointerup" && !buttons[tapping.index].hidden) {
        selected = selected === tapping.index ? undefined : tapping.index;
        schedule();
      }
      tapping = undefined;
    },
    draw(view: ReturnType<typeof createOpticalView>, astronaut: Group, camera: PerspectiveCamera, width: number, height: number,
      area: LabelBounds, image?: OrbiterImage | null,
    ) {
      const remnant = view.secondaryLens.w === 0;
      if (remnant !== showingRemnant) {
        buttons[0].setAttribute("aria-label", remnant ? remnantName : names[0]);
        showingRemnant = remnant;
      }

      const frames = [view.primaryFrame, view.secondaryFrame];
      const radii = [view.primaryLens.w, view.secondaryLens.w];
      for (const [index, frame] of frames.entries()) {
        positionTarget(index, frame.x, frame.y, frame.w * height * shadowToLensSpan,
          radii[index] > 0, index === Number(view.secondaryNear) ? 2 : 1, width, height);
      }
      if (!astronaut.visible) {
        if (selected === astronautIndex) selected = undefined;
        if (hovered === astronautIndex) hovered = undefined;
        if (focused === astronautIndex) focused = undefined;
      }
      astronaut.getWorldPosition(astronautCenter);
      astronautInView.copy(astronautCenter).applyMatrix4(camera.matrixWorldInverse);
      astronautCenter.project(camera);
      const astronautSize = 2.65 * astronaut.scale.y * height * camera.projectionMatrix.elements[5] / (-2 * astronautInView.z);
      positionTarget(astronautIndex, image?.x ?? astronautCenter.x, image?.y ?? astronautCenter.y,
        image ? Math.min(66, image.diameter * height) : astronautSize,
        image !== null && astronaut.visible && Math.abs(astronautCenter.z) < 1, 3, width, height);

      const next = [hovered, focused, selected].find((index) => index !== undefined && !buttons[index].hidden);
      const changed = active !== next;
      changeActive(next);
      if (next === undefined) return;

      const inspectingAstronaut = next === astronautIndex;
      const name = inspectingAstronaut ? astronautTitle : remnant ? remnantName : names[next];
      const contentChanged = name !== title.textContent;
      if (contentChanged) {
        title.textContent = name;
        if (inspectingAstronaut) title.append(emoji);
      }
      metrics.hidden = inspectingAstronaut;
      intro.hidden = !inspectingAstronaut;
      if (!inspectingAstronaut) {
        rows[2].row.hidden = !remnant;
        const radius = `${radii[next].toFixed(3)} sim. units`;
        if (remnant) {
          setMetric(0, "Initial mass retained", `${retainedPercent}%`);
          setMetric(1, "Radiated as waves", `${100 - retainedPercent}%`);
          setMetric(2, "Horizon radius", radius);
        } else {
          const share = Math.round(radii[next] / (radii[0] + radii[1]) * 100);
          setMetric(0, "Binary mass share", `${share}%`);
          setMetric(1, "Horizon radius", radius);
        }
      }

      const cardWidth = Math.min(cardMaxWidth, width - 2 * cardMargin);
      if (changed || contentChanged || measuredWidth !== cardWidth) {
        card.style.width = `${cardWidth}px`;
        cardHeight = card.offsetHeight;
        measuredWidth = cardWidth;
      }
      const { x: anchorX, y: anchorY, size } = anchors[next];
      const left = MathUtils.clamp(anchorX - 90, cardMargin, width - cardWidth - cardMargin);
      const gap = size / 2 + 8;
      const above = anchorY + gap + cardHeight > area.bottom && anchorY - area.top > area.bottom - anchorY;
      const top = MathUtils.clamp(above ? anchorY - gap - cardHeight : anchorY + gap,
        area.top, Math.max(area.top, area.bottom - cardHeight));
      bounds.left = left;
      bounds.right = left + cardWidth;
      bounds.top = top;
      bounds.bottom = top + cardHeight;
      const connector = (above ? anchorY - top - cardHeight : top - anchorY) - 10;
      card.dataset.side = above ? "above" : "below";
      card.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
      card.style.setProperty("--connector-x", `${(anchorX - left).toFixed(1)}px`);
      card.style.setProperty("--connector-length", `${Math.max(0, connector).toFixed(1)}px`);
    },
    dispose() { group.remove(); },
  };
}
