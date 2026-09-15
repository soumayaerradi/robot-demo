const net = require('net');
const EventEmitter = require('events');

class RobotConnection extends EventEmitter {
  constructor(port) {
    super();
    this.port = port;
    this.socket = null;
    this.buffer = '';
    this.commandQueue = [];
    this.processing = false;
    this.lastDistance = 0;
    this.moving = false;
    this.emergencyStop = false;
    this.pendingResolvers = new Map();
    this.eventWaiters = new Map();

    this.server = net.createServer((socket) => {
      console.log('Arduino connected via TCP');
      this.socket = socket;
      this.buffer = '';
      this.emit('connected');

      socket.on('data', (data) => this.handleData(data));
      socket.on('close', () => {
        if (this.socket === socket) {
          this.socket = null;
          this.rejectAllPending('Arduino disconnected');
          this.emit('disconnected');
        }
        console.log('Arduino disconnected');
      });
      socket.on('error', (err) => {
        console.error('Arduino TCP error:', err.message);
      });
    });

    this.server.listen(this.port, () => {
      console.log(`TCP bridge listening on :${this.port}`);
    });
  }

  get alive() {
    return !!this.socket;
  }

  get state() {
    return {
      alive: this.alive,
      distance: this.lastDistance,
      moving: this.moving,
      emergencyStop: this.emergencyStop,
    };
  }

  handleData(data) {
    this.buffer += data.toString();
    let newlineIndex;
    while ((newlineIndex = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newlineIndex).trim();
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (!line) continue;

      console.log('Received from Arduino:', line);
      this.emit('raw', line);

      try {
        const msg = JSON.parse(line);
        this.handleMessage(msg);
      } catch {
        this.emit('message', { type: 'raw', value: line });
      }
    }
  }

  handleMessage(msg) {
    if (msg.type === 'distance' && Number.isFinite(msg.value)) {
      this.lastDistance = msg.value;
    }
    if (msg.type === 'state') {
      this.moving = !!msg.moving;
      this.emergencyStop = !!msg.emergencyStop;
    }
    if (msg.type === 'event' && msg.event) {
      this.resolveEventWaiters(msg.event, msg);
    }
    if (msg.type === 'pong') {
      this.resolveEventWaiters('pong', msg);
    }

    this.emit('message', msg);
  }

  resolveEventWaiters(eventName, payload) {
    const keys = [...this.pendingResolvers.keys()].filter((k) => k.startsWith(`${eventName}:`));
    for (const key of keys) {
      const resolve = this.pendingResolvers.get(key);
      this.pendingResolvers.delete(key);
      resolve(payload);
    }
  }

  rejectAllPending(reason) {
    for (const [, reject] of this.pendingResolvers) {
      reject(new Error(reason));
    }
    this.pendingResolvers.clear();
    this.commandQueue = [];
    this.processing = false;
  }

  writeRaw(payload) {
    if (!this.socket) {
      throw new Error('Arduino not connected');
    }
    const line = typeof payload === 'string' ? payload : JSON.stringify(payload);
    this.socket.write(`${line}\n`);
  }

  enqueue(command) {
    return new Promise((resolve, reject) => {
      this.commandQueue.push({ command, resolve, reject });
      this.processQueue();
    });
  }

  async processQueue() {
    if (this.processing || this.commandQueue.length === 0) return;
    this.processing = true;

    while (this.commandQueue.length > 0) {
      const job = this.commandQueue.shift();
      try {
        const result = await job.command();
        job.resolve(result);
      } catch (err) {
        job.reject(err);
      }
    }

    this.processing = false;
  }

  waitForEvent(eventName, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const key = `${eventName}:${Date.now()}:${Math.random()}`;
      const timer = setTimeout(() => {
        this.pendingResolvers.delete(key);
        reject(new Error(`Timeout waiting for ${eventName}`));
      }, timeoutMs);

      this.pendingResolvers.set(key, (payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });
  }

  async sendAndWait(payload, eventName, timeoutMs = 15000) {
    const waitPromise = this.waitForEvent(eventName, timeoutMs);
    this.writeRaw(payload);
    return waitPromise;
  }

  async drive(speedL, speedR, durationMs) {
    return this.enqueue(async () => {
      await this.sendAndWait(
        { cmd: 'drive', speedL, speedR, durationMs },
        'move_complete',
        durationMs + 5000,
      );
      return { speedL, speedR, durationMs };
    });
  }

  async turn(direction, angleDeg, speed) {
    const timeoutMs = angleDeg * 18 + 5000;
    return this.enqueue(async () => {
      await this.sendAndWait({ cmd: 'turn', direction, angleDeg, speed }, 'turn_complete', timeoutMs);
      return { direction, angleDeg, speed };
    });
  }

  async stop() {
    return this.enqueue(async () => {
      this.writeRaw({ cmd: 'stop' });
      await new Promise((r) => setTimeout(r, 100));
      return { stopped: true };
    });
  }

  async ping() {
    return this.enqueue(async () => {
      await this.sendAndWait({ cmd: 'ping' }, 'pong', 3000);
      return { ok: true };
    });
  }

  async readDistance(timeoutMs = 2000) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const initial = this.lastDistance;

      const onMessage = (msg) => {
        if (msg.type === 'distance') {
          cleanup();
          resolve(msg.value);
        }
      };

      const timer = setInterval(() => {
        if (Date.now() - start > timeoutMs) {
          cleanup();
          reject(new Error('Timeout reading distance'));
        } else if (this.lastDistance !== initial && this.lastDistance >= 0) {
          cleanup();
          resolve(this.lastDistance);
        }
      }, 50);

      const cleanup = () => {
        clearInterval(timer);
        this.off('message', onMessage);
      };

      this.on('message', onMessage);
      if (this.lastDistance >= 0) {
        cleanup();
        resolve(this.lastDistance);
      }
    });
  }
}

module.exports = { RobotConnection };
