const WebSocket = require('ws');
const net = require('net');
const express = require('express');
const cors = require('cors');

const WS_PORT = 8080;
const TCP_PORT = 1337;
const HTTP_PORT = 3000;

const app = express();
app.use(cors());
app.use(express.json());

let browserClient = null;
let arduinoSocket = null;
let lastDistance = 0;

// ================================
// WEBSOCKET SERVER (Browser <-> Node)
// ================================
const wss = new WebSocket.Server({ port: WS_PORT });

wss.on('connection', (client) => {
  console.log('Browser connected via WebSocket');
  browserClient = client;

  client.on('message', (message) => {
    const payload = message.toString().trim();
    console.log('Command from browser:', payload);

    if (arduinoSocket) {
      // Trailing newline required by firmware
      arduinoSocket.write(payload + '\n');
    }
  });

  client.on('close', () => {
    if (browserClient === client) {
      browserClient = null;
    }
    console.log('Browser disconnected');
  });

  client.on('error', (err) => {
    console.error('WebSocket browser error:', err.message);
  });
});

// ================================
// TCP SERVER (Arduino <-> Node)
// ================================
const tcpServer = net.createServer((socket) => {
  console.log('Arduino connected via TCP');
  arduinoSocket = socket;

  let buffer = '';

  socket.on('data', (data) => {
    buffer += data.toString();

    let newlineIndex;
    while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);

      if (!line) continue;

      console.log('Received from Arduino:', line);

      try {
        const telemetry = JSON.parse(line);

        if (telemetry.type === 'distance' && Number.isFinite(telemetry.value)) {
          lastDistance = telemetry.value;
        }

        if (browserClient && browserClient.readyState === WebSocket.OPEN) {
          browserClient.send(JSON.stringify(telemetry));
        }
      } catch (err) {
        console.log('Non-JSON payload from Arduino:', line);

        if (browserClient && browserClient.readyState === WebSocket.OPEN) {
          browserClient.send(line);
        }
      }
    }
  });

  socket.on('close', () => {
    if (arduinoSocket === socket) {
      arduinoSocket = null;
    }
    console.log('Arduino disconnected');
  });

  socket.on('error', (err) => {
    console.error('Arduino TCP error:', err.message);
  });
});

tcpServer.listen(TCP_PORT, () => {
  console.log(`TCP bridge listening on :${TCP_PORT}`);
});

// ================================
// HTTP API
// ================================
app.get('/api/robot/status', (_req, res) => {
  res.json({
    distance: lastDistance,
    status: 'ok',
    arduinoConnected: !!arduinoSocket,
    browserConnected: !!browserClient,
  });
});

app.post('/api/robot/command', (req, res) => {
  const command = req.body;

  if (!arduinoSocket) {
    res.status(503).json({ ok: false, error: 'Arduino not connected' });
    return;
  }

  const payload = JSON.stringify(command);
  console.log('Command from HTTP:', payload);

  // Trailing newline required by firmware
  arduinoSocket.write(payload + '\n');

  res.json({ ok: true });
});

app.listen(HTTP_PORT, () => {
  console.log(`HTTP API listening on :${HTTP_PORT}`);
});