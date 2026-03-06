---
title: "swarmux: tmux-first local agent swarm orchestration"
date: 2026-03-06T13:20:00Z
draft: false
tags: ["by gh", "rust", "cli", "tmux", "agents", "automation"]
showToc: false
tocOpen: false
showReadingTime: true
showWordCount: true
cover:
  image: "/img/swarmux-cover.webp"
  alt: "swarmux tmux-first orchestration cover"
  hidden: false
---

I built **swarmux**, a Rust CLI for local, tmux-first swarm orchestration. It gives coding agents a narrow and predictable control plane while keeping operators in direct control through tmux panes and sessions.

Highlights:
- Submit and track tasks with deterministic states
- Start and monitor commands in managed tmux sessions
- Machine-readable JSON output for agent integrations
- Reconcile runtime state and prune finished resources
- Optional [beads](https://github.com/steveyegge/beads) task tracking backend

Links:
- GitHub: https://github.com/ghillb/swarmux
- Docs: http://gerohillebrandt.de/swarmux/
