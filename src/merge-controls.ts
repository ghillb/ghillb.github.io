import { PerspectiveCamera, Matrix4, Vector3 } from "three";
import { coalescence, inspiralDuration, mergerDuration } from "./merger";

const holdDuration = 1250;
const dragThreshold = 8;

export function createMergeControls(host: HTMLElement, signal: AbortSignal, schedule: () => void, activate: () => void) {
  const group = document.createElement("div");
  group.className = "merge-controls";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Binary black holes");

  const buttons = ["primary", "secondary"].map((name) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "merge-target";
    button.setAttribute("aria-label", `Hold to merge the ${name} black hole`);
    const tooltip = document.createElement("span");
    tooltip.className = "merge-tooltip";
    tooltip.setAttribute("aria-hidden", "true");
    tooltip.textContent = "Merge";
    const bar = document.createElement("span");
    bar.className = "merge-hold";
    bar.setAttribute("aria-hidden", "true");
    tooltip.append(bar);
    button.append(tooltip);
    button.hidden = true;
    group.append(button);
    return button;
  });

  const status = document.createElement("p");
  status.className = "merger-status";
  status.setAttribute("role", "status");
  status.hidden = true;
  group.append(status);
  host.append(group);

  let hold: { button: HTMLButtonElement; startedAt: number; input: number | string } | undefined;
  let confirmed: HTMLButtonElement | undefined;
  const projected = new Vector3();
  const pointInView = new Vector3();
  const local = { signal };

  function cancel() {
    if (!hold) return;
    delete hold.button.dataset.holding;
    hold.button.style.removeProperty("--hold");
    hold = undefined;
  }

  function begin(button: HTMLButtonElement, input: number | string) {
    if (hold || confirmed || button.hidden) return;
    hold = { button, startedAt: performance.now(), input };
    button.dataset.holding = "";
    button.style.setProperty("--hold", "0");
    schedule();
  }

  for (const button of buttons) {
    button.addEventListener("keydown", (event) => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (!event.repeat) begin(button, event.key);
    }, local);
    button.addEventListener("keyup", (event) => {
      if (hold?.input !== event.key) return;
      advance(performance.now());
      cancel();
    }, local);
    button.addEventListener("blur", () => {
      if (typeof hold?.input === "string") cancel();
    }, local);
    button.addEventListener("contextmenu", (event) => event.preventDefault(), local);
  }
  window.addEventListener("blur", cancel, local);

  function advance(now: number) {
    if (!hold) return;
    const fraction = Math.min(1, (now - hold.startedAt) / holdDuration);
    hold.button.style.setProperty("--hold", String(Math.max(0, fraction)));
    if (fraction === 1) {
      confirmed = hold.button;
      confirmed.dataset.confirmed = "";
      hold = undefined;
      activate();
    }
  }

  return {
    advance, cancel,
    get holding() { return !!hold; },
    press(event: PointerEvent) {
      const target = event.target;
      if (target instanceof HTMLButtonElement && buttons.includes(target)) begin(target, event.pointerId);
    },
    suppressDrag(event: PointerEvent, distance: number) {
      if (hold?.input !== event.pointerId) return false;
      if (distance < dragThreshold) return true;
      cancel();
      return false;
    },
    release(event: PointerEvent) {
      if (hold?.input !== event.pointerId) return;
      // A slow frame may have missed the last fraction of an otherwise valid hold.
      if (event.type === "pointerup") advance(performance.now());
      cancel();
    },
    draw(
      age: number | undefined, centers: readonly Vector3[], horizons: readonly number[],
      transform: Matrix4, camera: PerspectiveCamera, width: number, height: number,
    ) {
      if (confirmed && (age === undefined || age >= .18)) {
        delete confirmed.dataset.holding;
        delete confirmed.dataset.confirmed;
        confirmed.style.removeProperty("--hold");
        confirmed = undefined;
      }
      for (const [index, button] of buttons.entries()) {
        if (age !== undefined && button !== confirmed) {
          button.hidden = true;
          continue;
        }
        projected.copy(centers[index]).applyMatrix4(transform);
        pointInView.copy(projected).applyMatrix4(camera.matrixWorldInverse);
        projected.project(camera);
        const x = (1 + projected.x) * .5 * width;
        const y = (1 - projected.y) * .5 * height;
        const shadow = 2.6 * horizons[index] * height * camera.projectionMatrix.elements[5] / -pointInView.z;
        button.hidden = x < 25 || x > width - 25 || y < 52 || y > height - 50;
        button.style.setProperty("--merge-size", `${Math.max(44, shadow).toFixed(1)}px`);
        button.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      }
      if (age === undefined) {
        status.hidden = true;
        status.textContent = "";
        delete host.dataset.merger;
        return;
      }
      const phase = age < inspiralDuration ? "Inspiral"
        : age < coalescence ? "Merger"
        : age < mergerDuration ? "Ringdown" : "Remnant";
      status.hidden = false;
      if (status.textContent !== phase) {
        status.textContent = phase;
        host.dataset.merger = phase.toLowerCase();
      }
    },
    dispose() { group.remove(); },
  };
}
