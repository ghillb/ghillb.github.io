import swarmux from "./content/swarmux.md?raw";
import tmgc from "./content/tmgc.md?raw";
import aiAutoBlog from "./content/ai-auto-blog.md?raw";

export interface ArchivePost {
  id: string;
  name: string;
  title: string;
  date: string;
  body: string;
}

export const posts: readonly ArchivePost[] = [
  {
    id: "swarmux",
    name: "swarmux",
    title: "swarmux: tmux-first local agent swarm orchestration",
    date: "March 6, 2026",
    body: swarmux,
  },
  {
    id: "tmgc",
    name: "tmgc",
    title: "tmgc: Telegram MTProto Go CLI",
    date: "January 4, 2026",
    body: tmgc,
  },
  {
    id: "ai-auto-blog",
    name: "AI Auto Blog",
    title: "AI Auto Blog",
    date: "April 11, 2023",
    body: aiAutoBlog.replace("(/tags/daily-ai-summary/)", "(https://gerohillebrandt.de/tags/daily-ai-summary/)"),
  },
];
