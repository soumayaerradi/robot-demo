class Memory {
  constructor() {
    this.actionLog = [];
    this.events = [];
    this.homePose = { x: 0, y: 0, heading: 0 };
  }

  reset() {
    this.actionLog = [];
    this.events = [];
    this.homePose = { x: 0, y: 0, heading: 0 };
  }

  recordAction(action) {
    this.actionLog.push({ ...action, timestamp: new Date().toISOString() });
  }

  recordEvent(event, data = {}) {
    this.events.push({
      event,
      ...data,
      timestamp: new Date().toISOString(),
    });
    if (this.events.length > 50) {
      this.events.shift();
    }
  }

  setHomePose(estimatedPose) {
    this.homePose = { x: estimatedPose.x, y: estimatedPose.y, heading: estimatedPose.heading };
  }

  getRecentEvents(count = 5) {
    return this.events.slice(-count);
  }

  getReversePlan() {
    return [...this.actionLog].reverse().map((action) => invertAction(action)).filter(Boolean);
  }

  snapshot() {
    return {
      actionLog: [...this.actionLog],
      events: this.getRecentEvents(10),
      homePose: { ...this.homePose },
    };
  }
}

function invertAction(action) {
  if (action.type === 'drive') {
    const forward = action.speedL > 0 && action.speedR > 0;
    const backward = action.speedL < 0 && action.speedR < 0;
    if (forward) {
      return {
        skill: 'moveBackward',
        params: { durationMs: action.durationMs, speed: Math.abs(action.speedL) },
      };
    }
    if (backward) {
      return {
        skill: 'moveForward',
        params: { durationMs: action.durationMs, speed: Math.abs(action.speedL) },
      };
    }
  }
  if (action.type === 'turn') {
    return {
      skill: action.direction === 'left' ? 'turnRight' : 'turnLeft',
      params: { angleDeg: action.angleDeg, speed: action.speed },
    };
  }
  return null;
}

module.exports = { Memory };
