# EventVerse

[![CI](https://github.com/YSiddhartha119/EventVerse/actions/workflows/ci.yml/badge.svg)](https://github.com/YSiddhartha119/EventVerse/actions/workflows/ci.yml)

EventVerse is a real-time event coordination platform built to simplify the planning and execution of events for **teams and campus/organization communities**. Instead of relying on multiple communication platforms and spreadsheets, EventVerse provides one centralized workspace where organizers, team leads, and volunteers can coordinate efficiently.

The application is intentionally minimal and focuses only on the essential workflows required to organize an event, delivering a clean, production-quality experience.

---

## 🚀 Features

- **Role-Based Access Control:** Three distinct roles — Organizer, Team Lead, and Volunteer.
- **Natural-Language Ops Agent:** Controlled Read → Validate → Approve → Execute workflow agent with 7 scoped tools, deterministic JWT RBAC guardrails, conflict detection, idempotent approval state machine, and collapsible execution traces.
- **Real-Time Communication:** Live team channels and organizer broadcasting powered by Socket.IO.
- **Dynamic Scheduling:** Create, update, and manage event schedules in real-time.
- **Centralized Dashboard:** Real-time statistics, upcoming schedules, and latest announcements.
- **Cloudinary Integration:** Seamless upload and storage of event banners directly from the client.
- **Performance Optimized:** Includes in-memory key-value caching (NodeCache) to prevent database bottlenecks during high traffic.
- **Hardened Email OTP Verification:** Open registration for any valid email address backed by RFC-style syntax checks, typo/disposable domain blocking, DNS MX (with DoH fallback), and a 2-step **6-digit OTP** challenge stored as a keyed HMAC-SHA256 hash with a 10-minute MongoDB TTL index, timing-safe comparison, 5-attempt lockout, and 60s resend cooldowns.

---

## 🛠️ Tech Stack

- **Frontend:** React, Vite, React Router, CSS Custom Properties (Dark/Glassmorphism theme)
- **Backend:** Node.js, Express.js, Socket.IO
- **Database:** MongoDB Atlas, Mongoose
- **Storage:** Cloudinary (for image uploads)
- **Authentication:** JWT, bcryptjs

---

## ⚙️ Environment Variables

Create a `.env` file in the root of the project with the following keys:

```env
PORT=4000
NODE_ENV=development
MONGO_URI=<your_mongodb_atlas_connection_string>
JWT_SECRET=<your_secure_jwt_secret>
CLIENT_URL=http://localhost:5173

# Optional Ops Agent Live LLM Function Calling (falls back cleanly to deterministic NL planner if unset)
GEMINI_API_KEY=<optional_gemini_api_key>
# or OPENAI_API_KEY=<optional_openai_api_key>

# Cloudinary (Get these from your Cloudinary console)
CLOUDINARY_CLOUD_NAME=<your_cloud_name>
CLOUDINARY_API_KEY=<your_api_key>
CLOUDINARY_API_SECRET=<your_api_secret>
```

> **Note:** EventVerse uses Unsigned Uploads from the client-side for Cloudinary. Ensure you have an unsigned upload preset named `eventverse_banners` in your Cloudinary settings.

---

## 🏃 Getting Started

### 1. Install Dependencies
Install the required packages for both the backend and frontend:
```bash
npm install
```

### 2. Start the Backend Server
The backend handles the API, database connection, and Socket.IO server on port 4000.
```bash
npm run server
```

### 3. Start the Frontend Application
In a **new terminal window**, start the Vite development server:
```bash
npm run dev
```

Visit `http://localhost:5173` in your browser.

---

## 👥 User Roles & Capabilities

- **Organizer:** Creates the event, uploads the banner, manages the schedule, adds Team Leads and Volunteers, and can post global announcements.
- **Team Lead:** Manages their specific team, can add new volunteers to their team, and oversees team-specific real-time chat.
- **Volunteer:** Can view the event schedule and communicate in their assigned team's real-time chat channel.

---

## 🤖 Natural-Language Ops Agent Architecture

EventVerse includes a controlled **Ops Agent** (`server/tools/eventTools.js`, `server/agent/planner.js`, `server/agent/orchestrator.js`) rather than an unconstrained chat prompt:

1. **Plan & Read (Autonomous):** Parses operational commands (using Gemini/OpenAI tool calling when configured, or the built-in deterministic NL planner) and calls read-only tools (`get_room_members`, `list_room_tasks`, `find_idle_volunteers`, `summarize_room_activity`) against live MongoDB state.
2. **Validate & Guardrail (Deterministic):** Verifies caller identity/role strictly from the verified JWT (never trusting prompt claims), checks JSON schemas, detects double-booked volunteers / venue overlaps / volunteer shortfalls, and blocks unauthorized calls with `PERMISSION_DENIED`.
3. **Human-in-the-Loop Approval:** Saves `AgentActionPlan` documents (`pending_approval`, 5-minute TTL, unique `idempotencyKey`). **Zero database mutations occur** until the user clicks **Approve & Execute** (atomic lock prevents double-execution on duplicate clicks).
4. **Execute & Trace:** Runs approved tools, invalidates `NodeCache` dashboard keys, emits live Socket.IO updates, and stores an auditable **Execution Trace** inspectable via the collapsible **Agent Trace** drawer.

### Scoped Tool Registry (`server/tools/eventTools.js`)

| Tool | Type | Permitted Roles | Scope & Guardrails |
| :--- | :--- | :--- | :--- |
| `get_room_members` | Read | Organizer, Team Lead, Volunteer | Non-organizers scoped to own team |
| `list_room_tasks` | Read | Organizer, Team Lead, Volunteer | Non-organizers restricted to own team |
| `find_idle_volunteers` | Read | Organizer, Team Lead, Volunteer | Checks availability + schedule overlap |
| `summarize_room_activity` | Read | Organizer, Team Lead, Volunteer | Volunteers blocked from organizer & foreign rooms |
| `bulk_reassign_tasks` | Write (Approval) | Organizer, Team Lead | Team Leads scoped strictly to own team |
| `create_task_checklist` | Write (Approval) | Organizer, Team Lead | Team Leads scoped strictly to own team |
| `broadcast_room_alert` | Write (Approval) | Organizer, Team Lead | Global announcements restricted to Organizer |
| `update_volunteer_status` | Write (Approval) | Organizer, Team Lead, Volunteer | Self availability & optional team check-in |

---

## 🧪 Automated Testing & Quality Assurance

EventVerse includes a multi-layer automated test suite covering API/RBAC contracts, Ops Agent safety evals, end-to-end browser flows, load testing, and CI execution.

### Test & Eval Suite Structure

```text
evals/
└── agent_eval.js                  # 15-case Ops Agent eval (prompt injection, zero-idle edge cases, TTL, idempotency)
tests/
├── api/
│   ├── helpers/testEnv.js         # Isolated MongoDB (TEST_MONGO_URI or MongoMemoryServer) + cache reset
│   ├── auth.test.js               # Hardened 2-step OTP signup, lockout/TTL/cooldown, MX/DoH checks, role-lock & JWT tests
│   ├── rbac-and-events.test.js    # Organizer/Team Lead/Volunteer RBAC boundaries & channel isolation
│   └── ops-agent.test.js          # Ops Agent plan/approve/reject API, concurrency idempotency & RBAC
├── e2e/
│   ├── auth-and-onboarding.spec.js # UI auth validation & organizer event creation flow
│   ├── rbac-and-realtime.spec.js   # Multi-context RBAC checks & live Socket.IO chat delivery
│   └── ops-agent.spec.js           # Command bar -> Action Plan Card -> Approve -> Trace Drawer & Volunteer block
└── load/
    └── dashboard-load.js          # k6 load benchmark (NodeCache-backed dashboard vs uncached queries)
```

### Run API & RBAC Tests (Jest + Supertest)

```bash
npm run test:api
```

### Run Ops Agent Guardrail & Workflow Evals (15 Cases)

```bash
npm run eval:agent
```

### Run End-to-End Tests (Playwright)

```bash
npm run build
npx playwright install chromium
npm run test:e2e
```

### Run Load Tests (k6)

With the server running on `http://127.0.0.1:4000` (or pass `-e BASE_URL=...`):

```bash
k6 run tests/load/dashboard-load.js
```

### Run Full Stack Locally with Docker Compose

```bash
docker compose up --build
```
