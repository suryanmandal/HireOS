# HireOS — UI/UX Architecture & Design System

HireOS adopts a **Pure White Minimalist Light Mode** design language modeled after high-density productivity tools (Linear, Notion, Stripe). Candidate skill matrices, ATS score breakdowns, and policy citations demand crisp legibility without dark-mode contrast fatigue or decorative visual noise.

---

## 1. Visual Tokens & Surface Hierarchy

Defined globally in [`frontend/src/app/globals.css`](../frontend/src/app/globals.css):

| Token | Hex | Role |
| :--- | :--- | :--- |
| `--bg-primary` | `#FFFFFF` | Primary canvas, cards, modals, and policy chat surface |
| `--bg-secondary` | `#F9FAFB` | Sidebar rail, table headers, document drawer, input wells |
| `--bg-hover` | `#F3F4F6` | Subtle table row hover and secondary button hover states |
| `--border-subtle` | `#E5E7EB` | `1px` structural hairline borders replacing heavy drop shadows |
| `--border-strong` | `#D1D5DB` | Active input borders and dashed upload dropzones |
| `--text-primary` | `#111827` | Headings, candidate names, KPI figures, body prose |
| `--text-secondary` | `#4B5563` | Subheadings, descriptions, policy excerpts |
| `--text-muted` | `#9CA3AF` | Placeholders, timestamps, secondary metadata |
| `--accent-primary` | `#18181B` | High-contrast zinc-black primary CTA buttons |
| `--accent-interactive` | `#2563EB` | Interactive links, citation badges (`[Filename, Page X]`), focus rings |
| Semantic Success | `#ECFDF5` / `#059669` | Matched skills, `Shortlisted` badges, bias-audit verified pill |
| Semantic Warning | `#FFFBEB` / `#D97706` | Partial/adjacent skills, `Review` status badges |
| Semantic Danger | `#FEF2F2` / `#DC2626` | Missing critical skills, `Rejected` status, validation alerts |

---

## 2. Typography Pairing

Loaded via `next/font/google` in [`frontend/src/app/layout.tsx`](../frontend/src/app/layout.tsx):
* **`Inter` (`--font-sans`):** All UI navigation, headings, form controls, and conversational responses.
* **`JetBrains Mono` (`--font-mono`):** Dashboard KPI numbers (`28px` SemiBold, `-0.02em`), ATS fit score ring (`0–100`), chunk counts, LLM engine indicators, and `[Filename, Page X]` citation tags.

---

## 3. Navigation & User Journey Architecture

```text
  / (Home Page — Unauthenticated Entry)
  ├── Navbar: Brand · Dashboard · ATS Screener · HR Copilot · [Sign in / Sign up]
  ├── Dismissible Role CTA Modal:
  │     ├── "I'm a Recruiter" ──► /dashboard (Guest Recruiter JWT)
  │     ├── "I'm an Employee" ──► /copilot   (Guest Employee JWT)
  │     └── Cross [X] / Esc   ──► Dismisses modal, stays cleanly on /
  ├── /login (Optional Email/Password Sign-In & Registration)
  ├── /dashboard (Recruiter KPIs, Job Creation, Pipeline Table, CSV/JSON Export, Invite Modal)
  ├── /screener  (Split-Pane JD + PDF/DOCX Uploader vs ScoreGauge + Skill Matrix + 5 Questions)
  └── /copilot   (Policy Knowledge Base Drawer + Zero-Hallucination Citation Chat)
```

---

## 4. Accessibility & Modern Web Platform Patterns

* **Native `<dialog>` Top-Layer Modals (`ModalDialog.tsx`):** Uses `dialog.showModal()` for browser-managed `inert` background behavior, `Esc` dismissal, `overscroll-behavior: contain` backdrop scroll locking, and `closedby="any"` light-dismiss with pointer-coordinate fallback for browsers without native `closedBy` support.
* **Post-Interaction Validation (`globals.css` & `login/page.tsx`):** Uses `:user-invalid` rather than eager `:invalid` so required inputs aren't flagged red prior to user interaction, paired with `autocomplete` attributes (`username`, `current-password`, `new-password`), `spellcheck="false"` on emails, and an `aria-pressed` password unmask toggle.
* **Semantic Scrollable Data Tables (`dashboard/page.tsx`):** Uses `<table>`, sticky `<thead>`, `<th scope="col|row">`, and `role="region" tabIndex={0}` for keyboard horizontal scrolling.
* **IME-Safe Chat Composition (`PolicyChat.tsx`):** Checks `!e.nativeEvent.isComposing` before handling `Enter` submission so multi-keystroke IME input is never prematurely interrupted.
