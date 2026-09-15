# Robot Demo — Embodied AI Agent

Real-time IoT demo: Angular dashboard + Node.js agent bridge + Arduino UNO R4 WiFi (Toborino).

## Architecture

```
Browser (Angular)  ←WebSocket→  robot-bridge (Agent + GPT Planner)  ←TCP→  Toborino
```

The LLM runs on the server, not on the robot. Toborino exposes motors + proximity sensor only.

## 1) Configure bridge

```bash
cd robot-bridge
cp .env.example .env
# Add OPENAI_API_KEY to .env (optional — fallback plans work without it)
npm install
npm start
```

Ports:
- WebSocket: `8080`
- Arduino TCP: `1337`
- HTTP API: `3000`

## 2) Start dashboard

```bash
cd robot-dashboard
npm install
npm start
```

Open `http://localhost:4200` — use **Agent** mode for the talk demo, **Manual** for fallback D-pad control.

## 3) Upload firmware

Open `robot-firmware/robot-firmware.ino`, set WiFi credentials and `server_host`, then upload to **Arduino UNO R4 WiFi**.

## Agent API

| Endpoint | Description |
|----------|-------------|
| `GET /api/agent/state` | Full agent snapshot |
| `POST /api/agent/goal` | `{ "goal": "Explore this area..." }` |
| `POST /api/agent/stop` | Abort agent loop |
| `POST /api/agent/demo/explore` | Preset: 60s exploration |
| `POST /api/agent/demo/return` | Preset: return home |
| `POST /api/agent/demo/stop` | Preset: emergency stop |

## Three-tier safety

| Layer | Default | Role |
|-------|---------|------|
| AI preference | 30 cm | Planning — prefer not to get closer |
| Safety Supervisor | 20 cm | Software — FORWARD DENIED |
| Firmware emergency | 15 cm | Hardware — HARD STOP |

## Talk demo script (4 chapters, one session)

1. **Explore** — natural language goal; watch scan → belief update → move
2. **Dynamic obstacle** — hand/box in front; supervisor or firmware stop → replan
3. **Conservative vs aggressive** — same safety, different strategy from goal wording
4. **Return home** — approximate; error is the point ("it only remembers what it believes it did")

Presets: `explore`, `conservative`, `aggressive`, `return`, `stop`

## Calibration

Tune in `robot-bridge/.env`:

- `PLANNING_CLEARANCE_CM`, `SAFETY_SUPERVISOR_CM`, `FIRMWARE_EMERGENCY_CM`
- `CM_PER_MS` — dead-reckoning visualization only, never used for safety
- `DEMO_SCAN_PAUSE_MS` — pause after first scan so audience can read dashboard

## Project structure

- `robot-dashboard` — Angular UI (agent panels + manual fallback)
- `robot-bridge` — WebSocket/TCP bridge + embodied AI agent loop
- `robot-firmware` — Arduino firmware with structured commands
