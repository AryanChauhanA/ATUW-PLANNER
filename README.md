# ATUW Planner

🚀 **Live at:** [atuw.me](https://atuw.me)

A modern, intelligent time-blocking and routine management platform. ATUW Planner is designed to help users visualize their week, build consistent habits, enforce discipline, and eventually leverage AI to automatically optimize their daily schedules.

**Current release:** Phase 2 is merged into `main` and deployed at the live site above. See [ROADMAP.md](ROADMAP.md) for validation results and outstanding technical checks.

Guest tasks, notes, completion history, and preferences are saved in this browser on this device. Optional Google sign-in connects account workspaces to Supabase cloud storage. Offline editing is available in an already loaded, initialized writable workspace; opening or reloading the app while offline is not supported yet. Clearing browser/site data can remove local and unsynced records. Full PWA support remains a future phase.

## ✨ Core Features

### 📅 Advanced Time Blocking
* **Dynamic Weekly Grid:** Intuitive visual scheduling for both one-time tasks and recurring routines.
* **Daily Agenda & Live Status:** A dashboard for today's tasks, with "Happening Now" and "Up Next" panels.
* **Overlap Checks:** The task editor checks proposed blocks against currently loaded tasks before saving.
* **Dated Tasks & Schedule History:** One-time tasks leave the active grid after their scheduled week, including an overnight task's ending week, without erasing completion history. Save and restore schedule snapshots from History.

### 🧠 Focus & Discipline
* **Anti-Procrastination (Strict Mode):** A ruthless global rule that locks expired tasks, preventing users from checking off missed time blocks and forcing honest accountability.
* **Contextual Audio UI:** Premium, lightweight synthetic auditory feedback (Success, Create, Danger) built entirely with the browser's native Web Audio API, with an audio toggle in Settings.
* **Multi-Tab Editing:** One editable tab per workspace, with view-only access in other tabs and a confirmed editing handoff when needed.

### 📈 Consistency Tracking
* **Contribution Grid:** A GitHub-style heatmap that tracks daily productivity streaks and task completion history.
* **Neural Capture:** Quick brain-dumps from the dashboard, with hubs and branches in the dedicated Neural Notes view. The open hub, branch, and editor location are retained when switching between planner pages in the loaded app.

### 🎨 Deep Personalization
* **Adaptive Workflow:** Global toggles for 12h/24h time formats and Sunday/Monday week starts.
* **Theming Engine:** Full Dark/Light mode support with customizable accent colors (Cyan, Magenta, Emerald, Amber), a subtle ATUW-inspired geometric texture, and themed scrollbars.
* **Responsive Workspace:** Desktop sidebar and floating mobile navigation, with themed confirmation dialogs.
* **Data Recovery & Import:** Explicit guest task/note import after sign-in and recovery of eligible older browser data. Originals are retained, repeated imports skip copied records, and completion history and streaks are kept separate from imported content.

## 🛠️ Tech Stack

* **Frontend:** React + Vite
* **Styling:** Tailwind CSS (Glassmorphism & Modern UI)
* **State Management:** React Context API + external-store subscriptions
* **Cloud Storage & Auth:** Supabase JavaScript client for PostgreSQL-backed storage and optional Google OAuth, with account-scoped local caches and pending-change queues.
* **Icons:** Lucide-React
* **Audio:** Native Web Audio API Synthesizer

## 🚀 The Roadmap (Path to v2.0)

ATUW Planner combines local editing and cloud-connected workspaces, with AI scheduling and full offline app support planned next.

- [X] **Phase 1: Hybrid Cloud (Supabase):** Cloud-storage and optional Google Auth integration, with account-scoped local caches and retry queues.
- [X] **Phase 2: Live Deployment:** Merged into `main` and deployed to [atuw.me](https://atuw.me), including responsive UI, theme/audio polish, and workspace handoff controls.
- [ ] **Phase 3: The AI Engine:** Integrating a Large Language Model (LLM) to auto-generate and pack schedules based on user-defined scheduling logic (Balanced, Aggressive, Relaxed).
- [ ] **Phase 4: Progressive Web App (PWA):** Service-worker support for offline app loading/reloading and an installable experience on supported devices.

Detailed test coverage, compatibility limitations, and pending technical verification are maintained in [ROADMAP.md](ROADMAP.md).

## 💻 Getting Started

To run ATUW Planner locally, use Git, npm, and Node.js 22.12 or newer (Node.js 20.19+ on the 20.x line is also supported by Vite). Editing requires a browser with Web Locks support and HTTPS or localhost.

1. Clone the repository:

   git clone [github.com/AryanChauhanA/ATUW-PLANNER](https://github.com/AryanChauhanA/ATUW-PLANNER)

2. Enter the project directory and install dependencies:

   ```sh
   cd ATUW-PLANNER
   npm install
   ```

3. Create a `.env` file in the project root with your Supabase project's public client values:

   ```env
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=your-public-anon-key
   ```

   Both variables are required by the current client initialization, including guest mode. Use the public anon key, never a service-role key.

4. Start the development server:

   ```sh
   npm run dev
   ```

   Open the localhost URL printed by Vite, usually `http://localhost:5173`.
