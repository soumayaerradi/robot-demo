const express = require('express');
const cors = require('cors');
const config = require('./lib/config');
const { WsHub } = require('./lib/ws-hub');
const { RobotConnection } = require('./lib/robot-connection');
const { AgentLoop } = require('./agent/agent-loop');

const app = express();
app.use(cors());
app.use(express.json());

const wsHub = new WsHub(config.wsPort);
const robot = new RobotConnection(config.tcpPort);

const broadcast = (payload) => wsHub.broadcast(payload);

const agent = new AgentLoop(robot, broadcast);

robot.on('message', (msg) => {
  broadcast(msg);
});

robot.on('connected', () => broadcast({ type: 'robot', event: 'connected' }));
robot.on('disconnected', () => broadcast({ type: 'robot', event: 'disconnected' }));

// Manual mode: browser sends motor commands directly
wsHub.wss.on('connection', (client) => {
  console.log('Browser connected via WebSocket');

  client.send(JSON.stringify({ type: 'agent', ...agent.getState() }));

  client.on('message', (message) => {
    const payload = message.toString().trim();
    console.log('Command from browser:', payload);

    if (agent.running) {
      client.send(JSON.stringify({ type: 'error', message: 'Agent is running — stop agent first for manual control' }));
      return;
    }

    try {
      const cmd = JSON.parse(payload);
      robot.writeRaw(cmd);
    } catch {
      robot.writeRaw(payload);
    }
  });
});

// Robot status
app.get('/api/robot/status', (_req, res) => {
  res.json({
    ...robot.state,
    browserConnected: wsHub.clientCount > 0,
  });
});

app.post('/api/robot/command', (req, res) => {
  if (!robot.alive) {
    res.status(503).json({ ok: false, error: 'Arduino not connected' });
    return;
  }
  if (agent.running) {
    res.status(409).json({ ok: false, error: 'Agent is running' });
    return;
  }
  robot.writeRaw(req.body);
  res.json({ ok: true });
});

// Agent API
app.get('/api/agent/state', (_req, res) => {
  res.json(agent.getState());
});

app.post('/api/agent/goal', async (req, res) => {
  const goal = req.body?.goal || req.body?.text;
  if (!goal) {
    res.status(400).json({ ok: false, error: 'Missing goal' });
    return;
  }
  if (!robot.alive) {
    res.status(503).json({ ok: false, error: 'Arduino not connected' });
    return;
  }

  res.json({ ok: true, accepted: true });
  agent.startGoal(goal).catch((err) => {
    console.error('Agent error:', err);
    broadcast({ type: 'agent', ...agent.getState(), error: err.message });
  });
});

app.post('/api/agent/stop', async (_req, res) => {
  const state = await agent.stop();
  res.json({ ok: true, state });
});

app.post('/api/agent/demo/:preset', async (req, res) => {
  if (!robot.alive) {
    res.status(503).json({ ok: false, error: 'Arduino not connected' });
    return;
  }
  res.json({ ok: true, preset: req.params.preset });
  agent.runPreset(req.params.preset).catch((err) => {
    console.error('Preset error:', err);
  });
});

app.listen(config.httpPort, () => {
  console.log(`HTTP API listening on :${config.httpPort}`);
  console.log(`WebSocket listening on :${config.wsPort}`);
  if (!config.openaiApiKey) {
    console.warn('OPENAI_API_KEY not set — agent will use fallback plans only');
  }
});
