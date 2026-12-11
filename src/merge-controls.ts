import { coalescence, inspiralDuration, mergerDuration } from "./merger";

const holdDuration = 2000;
const dragThreshold = 8;

export function createMergeControls(host: HTMLElement, signal: AbortSignal, schedule: () => void, activate: () => void) {
  const group = document.createElement("div");
  group.className = "merge-controls";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "merger-status merge-button";
  button.setAttribute("aria-label", "Hold for 2 seconds to merge the black holes");
  button.title = button.getAttribute("aria-label") ?? "";
  button.textContent = "Merge";
  const bar = document.createElement("span");
  bar.className = "merge-hold";
  bar.setAttribute("aria-hidden", "true");
  button.append(bar);

  const status = document.createElement("p");
  status.className = "merger-status";
  status.setAttribute("role", "status");
  status.hidden = true;
  group.append(button, status);
  host.append(group);

  let hold: { startedAt: number; input: number | string } | undefined;
  const local = { signal };

  function cancel() {
    if (!hold) return;
    delete button.dataset.holding;
    button.style.removeProperty("--hold");
    hold = undefined;
  }

  function begin(input: number | string) {
    if (hold || button.hidden) return;
    hold = { startedAt: performance.now(), input };
    button.dataset.holding = "";
    button.style.setProperty("--hold", "0");
    schedule();
  }

  function advance(now: number) {
    if (!hold) return;
    const fraction = Math.min(1, (now - hold.startedAt) / holdDuration);
    if (fraction >= 1) {
      cancel();
      activate();
    } else {
      button.style.setProperty("--hold", String(Math.max(0, fraction)));
    }
  }

  button.addEventListener("keydown", (event) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    if (!event.repeat) begin(event.key);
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
  window.addEventListener("blur", cancel, local);

  return {
    advance, cancel, button, status,
    get holding() { return !!hold; },
    press(event: PointerEvent) {
      if (event.target === button) begin(event.pointerId);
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
    draw(age: number | undefined) {
      button.hidden = age !== undefined;
      status.hidden = age === undefined;
      if (age === undefined) {
        status.textContent = "";
        delete host.dataset.merger;
        return;
      }
      const phase = age < inspiralDuration ? "Inspiral"
        : age < coalescence ? "Merger"
        : age < mergerDuration ? "Ringdown" : "Remnant";
      if (status.textContent !== phase) {
        status.textContent = phase;
        host.dataset.merger = phase.toLowerCase();
      }
    },
    dispose() { group.remove(); },
  };
}
