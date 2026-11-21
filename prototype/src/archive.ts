import swarmux from "./content/swarmux.md?raw";
import tmgc from "./content/tmgc.md?raw";
import aiAutoBlog from "./content/ai-auto-blog.md?raw";

export interface OrbitEntry {
  id: string;
  name: string;
  title: string;
  kind: "Post" | "Project";
  date?: string;
  body: string;
  source?: string;
  shape: "ringed" | "planet" | "asteroid" | "moon" | "station";
  radius: number;
  inclination: number;
  phase: number;
  size: number;
}

export const hologramColor = "#ffae76";

export const archive: readonly OrbitEntry[] = [
  {
    id: "swarmux",
    name: "swarmux",
    title: "swarmux: tmux-first local agent swarm orchestration",
    kind: "Post",
    date: "March 6, 2026",
    body: swarmux,
    shape: "ringed",
    radius: 10.20,
    inclination: 0.72,
    phase: 2.28,
    size: 0.216,
  },
  {
    id: "tmgc",
    name: "tmgc",
    title: "tmgc: Telegram MTProto Go CLI",
    kind: "Post",
    date: "January 4, 2026",
    body: tmgc,
    shape: "planet",
    radius: 9.40,
    inclination: 0.80,
    phase: 0.84,
    size: 0.247,
  },
  {
    id: "ai-auto-blog",
    name: "AI Auto Blog",
    title: "AI Auto Blog",
    kind: "Post",
    date: "April 11, 2023",
    body: aiAutoBlog.replace("(/tags/daily-ai-summary/)", "(https://gerohillebrandt.de/tags/daily-ai-summary/)"),
    shape: "asteroid",
    radius: 9.81,
    inclination: 0.90,
    phase: 4.52,
    size: 0.205,
  },
  {
    id: "cybu",
    name: "cybu.nvim",
    title: "cybu.nvim",
    kind: "Project",
    body: "A Neovim plugin that shows where you’re going as you cycle buffers. It displays surrounding buffers in a customizable notification window so you can recognise the next file before switching to it.",
    source: "https://github.com/ghillb/cybu.nvim",
    shape: "moon",
    radius: 10.66,
    inclination: 0.83,
    phase: 5.80,
    size: 0.187,
  },
  {
    id: "dotfiles",
    name: "dotfiles",
    title: "dotfiles",
    kind: "Project",
    body: "My configuration files and environment setup. Browse the repository for the settings that shape my day-to-day development workflow.",
    source: "https://github.com/ghillb/dotfiles",
    shape: "station",
    radius: 10.98,
    inclination: 0.77,
    phase: 3.55,
    size: 0.162,
  },
];
