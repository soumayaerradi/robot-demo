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
  console.log('Browser connesso via WebSocket');
  browserClient = client;

  client.on('message', (message) => {
    const payload = message.toString().trim();
    console.log('Comando da browser:', payload);

    if (arduinoSocket) {
      // IMPORTANTE: newline finale
      arduinoSocket.write(payload + '\n');
    }
  });

  client.on('close', () => {
    if (browserClient === client) {
      browserClient = null;
    }
    console.log('Browser disconnesso');
  });

  client.on('error', (err) => {
    console.error('Errore WebSocket browser:', err.message);
  });
});

// ================================
// TCP SERVER (Arduino <-> Node)
// ================================
const tcpServer = net.createServer((socket) => {
  console.log('Arduino connesso via TCP');
  arduinoSocket = socket;

  let buffer = '';

  socket.on('data', (data) => {
    buffer += data.toString();

    let newlineIndex;
    while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);

      if (!line) continue;

      console.log('Ricevuto da Arduino:', line);

      try {
        const telemetry = JSON.parse(line);

        if (telemetry.type === 'distance' && Number.isFinite(telemetry.value)) {
          lastDistance = telemetry.value;
        }

        if (browserClient && browserClient.readyState === WebSocket.OPEN) {
          browserClient.send(JSON.stringify(telemetry));
        }
      } catch (err) {
        console.log('Payload non JSON da Arduino:', line);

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
    console.log('Arduino disconnesso');
  });

  socket.on('error', (err) => {
    console.error('Errore TCP Arduino:', err.message);
  });
});

tcpServer.listen(TCP_PORT, () => {
  console.log(`TCP bridge pronto su :${TCP_PORT}`);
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
    res.status(503).json({ ok: false, error: 'Arduino non connesso' });
    return;
  }

  const payload = JSON.stringify(command);
  console.log('Comando da HTTP:', payload);

  // IMPORTANTE: newline finale
  arduinoSocket.write(payload + '\n');

  res.json({ ok: true });
});

app.listen(HTTP_PORT, () => {
  console.log(`HTTP API pronta su :${HTTP_PORT}`);
});