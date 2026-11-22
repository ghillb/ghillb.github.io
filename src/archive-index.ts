export const archivePath = "/posts/";

export interface PostDetails {
  id: string;
  name: string;
  title: string;
  description: string;
  published: string;
  path: string;
  tags: readonly string[];
  cover: { src: string; alt: string };
}

export const archiveIndex: readonly PostDetails[] = [
  {
    id: "swarmux",
    name: "swarmux",
    title: "swarmux: tmux-first local agent swarm orchestration",
    description: "A Rust CLI for running and tracking local coding-agent tasks in tmux, with deterministic task states and machine-readable output.",
    published: "2026-03-06T13:20:00Z",
    path: "/posts/004-swarmux/",
    tags: ["by gh", "rust", "cli", "tmux", "agents", "automation"],
    cover: { src: "/img/swarmux-cover.webp", alt: "swarmux tmux-first orchestration cover" },
  },
  {
    id: "tmgc",
    name: "tmgc",
    title: "tmgc: Telegram MTProto Go CLI",
    description: "A Go CLI for Telegram MTProto automation, with QR login, chat search, scheduled messages, and machine-readable output.",
    published: "2026-01-04T12:00:00Z",
    path: "/posts/003-tmgc/",
    tags: ["by gh", "go", "cli", "telegram", "mtproto"],
    cover: { src: "/img/tmgc-cover.webp", alt: "Friendly assistant at a Telegram CLI" },
  },
  {
    id: "ai-auto-blog",
    name: "AI Auto Blog",
    title: "AI Auto Blog",
    description: "A three-year experiment that used LLM APIs and GitHub Actions to generate and publish daily summaries about AI.",
    published: "2023-04-11T07:15:00+01:00",
    path: "/posts/ai-auto-blog/",
    tags: ["by gh", "automation", "gpt", "openai", "github actions"],
    cover: {
      src: "https://user-images.githubusercontent.com/35503959/230745225-232c810b-0abf-4dfa-9261-2c707354691a.png",
      alt: "Wise owl",
    },
  },
];

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

export function displayDate(published: string) {
  return dateFormat.format(new Date(published));
}
