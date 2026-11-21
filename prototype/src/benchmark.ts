export interface BenchmarkStats {
  median: number;
  p95: number;
}

export interface BenchmarkResult {
  backend: string;
  adapter: string;
  width: number;
  height: number;
  tracers: number;
  gasGrid: [number, number];
  dragLensSize: number;
  samples: number;
  steady: BenchmarkStats;
  drag: BenchmarkStats;
}

export function summarize(samples: number[]): BenchmarkStats {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
  return { median: at(.5), p95: at(.95) };
}

export function showBenchmark(run: () => Promise<BenchmarkResult>, backend: string, fallback?: string) {
  const panel = document.createElement("section");
  panel.className = "benchmark-panel";
  panel.setAttribute("aria-label", "Renderer benchmark");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "hud-button";
  button.textContent = `Benchmark ${backend === "webgpu" ? "WebGPU" : "WebGL"}`;
  const progress = document.createElement("p");
  progress.setAttribute("role", "status");
  progress.textContent = fallback ?? "Measures complete frames at fixed quality.";
  panel.append(button, progress);
  document.querySelector(".observatory")?.append(panel);

  button.addEventListener("click", async () => {
    button.disabled = true;
    delete panel.dataset.result;
    progress.textContent = "Running fixed camera and simulation steps…";
    try {
      const result = await run();
      panel.dataset.result = JSON.stringify(result);
      const fmt = (value: number) => `${value.toFixed(1)} ms`;
      progress.textContent = `${result.width} × ${result.height} · ${result.tracers.toLocaleString()} tracers · ${result.adapter}`;
      const previous = panel.querySelector("table");
      previous?.remove();
      const table = document.createElement("table");
      const head = table.createTHead();
      const header = head.insertRow();
      for (const title of ["Frame", "Median", "95th percentile"]) {
        const column = document.createElement("th");
        column.scope = "col";
        column.textContent = title;
        header.append(column);
      }
      const body = table.createTBody();
      for (const [label, stats] of [["Steady view", result.steady], ["Dragging", result.drag]] as const) {
        const row = body.insertRow();
        row.insertCell().textContent = label;
        row.insertCell().textContent = fmt(stats.median);
        row.insertCell().textContent = fmt(stats.p95);
      }
      panel.append(table);
    } catch (error) {
      progress.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      button.disabled = false;
    }
  });
}
