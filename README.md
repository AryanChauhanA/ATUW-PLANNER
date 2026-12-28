# ATUW Planner

🚀 **Live at:** [atuw.me](https://atuw.me)

A modern, intelligent time-blocking and routine management platform. ATUW Planner is designed to help users visualize their week, build consistent habits, enforce discipline, and eventually leverage AI to automatically optimize their daily schedules.

**Development status:** This README describes the current `assisted/minor-fix` workspace, including changes awaiting review. These changes have not been verified as deployed to the production app linked above. See [validation results and open gates](ROADMAP.md).

Guest tasks, notes, and completion history are saved in this browser on this device. Offline editing works once the app is loaded; loading or reloading it while offline is not supported yet. Service-worker/PWA support remains on the roadmap.

## ✨ Core Features

### 📅 Advanced Time Blocking
* **Dynamic Weekly Grid:** Intuitive visual scheduling for both one-time tasks and recurring routines.
* **Daily Agenda & Live Status:** A dashboard for today's tasks, with "Happening Now" and "Up Next" panels.
* **Overlap Checks:** The task editor checks proposed blocks against currently loaded tasks before saving. This is not a guarantee of conflict-free schedules or cross-device conflict resolution.

### 🧠 Focus & Discipline
* **Anti-Procrastination (Strict Mode):** A ruthless global rule that locks expired tasks, preventing users from checking off missed time blocks and forcing honest accountability.
* **Contextual Audio UI:** Premium, lightweight synthetic auditory feedback (Success, Create, Danger) built entirely with the browser's native Web Audio API.

### 📈 Consistency Tracking
* **Contribution Grid:** A GitHub-style heatmap that tracks daily productivity streaks and task completion history.
* **Neural Capture:** Quick brain-dumps from the dashboard, with hubs and branches in the dedicated Neural Notes view.

### 🎨 Deep Personalization
* **Adaptive Workflow:** Global toggles for 12h/24h time formats and Sunday/Monday week starts.
* **Theming Engine:** Full Dark/Light mode support with customizable accent colors (Cyan, Magenta, Emerald, Amber).

## 🛠️ Tech Stack

* **Frontend:** React + Vite
* **Styling:** Tailwind CSS (Glassmorphism & Modern UI)
* **State Management:** React Context API + external-store subscriptions
* **Cloud Storage & Auth:** Supabase JavaScript client for PostgreSQL-backed storage and optional Google OAuth; authenticated behavior and live policies still require verification.
* **Icons:** Lucide-React
* **Audio:** Native Web Audio API Synthesizer

## 🚀 The Roadmap (Path to v2.0)

ATUW Planner is evolving from a standalone offline tool into a connected, AI-powered productivity ecosystem.

- [X] **Phase 1: Hybrid Cloud (Supabase):** Client integration for cloud storage and optional Google Auth. The development branch includes account-scoped local caches and retry queues; authenticated sync, account isolation, and reset safety remain subject to the checks below.
- [X] **Phase 2: Live Deployment:** Vercel deployment configuration and the production site linked above. Deployment of the current development-branch changes has not been verified.
- [ ] **Phase 3: The AI Engine:** Integrating a Large Language Model (LLM) to auto-generate and pack schedules based on user-defined scheduling logic (Balanced, Aggressive, Relaxed).
- [ ] **Phase 4: Progressive Web App (PWA):** Generating service workers for native installation on iOS and Android.

Checked phases describe implementation milestones, not verified sync guarantees or confirmation that the current branch is deployed.

**Data-safety validation on the current development workspace:** local signed-out guest browser checks are complete,
including offline editing, reload persistence and automatic multi-tab handoff.
Real-auth, account-isolation, authenticated guest-import/sync/reset and live-policy
checks remain **required before merge**. See [validation results and open gates](ROADMAP.md).

## 💻 Getting Started

To run ATUW Planner locally, use Git, npm, and Node.js 22.12 or newer (Node.js 20.19+ on the 20.x line is also supported by this checkout's Vite version). Guest editing requires a browser with Web Locks support; use the local server URL below.

1. Clone the repository:

   git clone [github.com/AryanChauhanA/ATUW-PLANNER](https://github.com/AryanChauhanA/ATUW-PLANNER)
