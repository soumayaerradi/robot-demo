const WebSocket = require('ws');

class WsHub {
  constructor(port) {
    this.clients = new Set();
    this.wss = new WebSocket.Server({ port });
    this.wss.on('connection', (client) => {
      this.clients.add(client);
      client.on('close', () => this.clients.delete(client));
      client.on('error', () => this.clients.delete(client));
    });
  }

  broadcast(payload) {
    const message = typeof payload === 'string' ? payload : JSON.stringify(payload);
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    }
  }

  get clientCount() {
    return this.clients.size;
  }
}

module.exports = { WsHub };
