const config = require('../lib/config');

/** Inferred zone labels — based on planning clearance, not ground truth. */
function classifyDistance(cm) {
  if (cm < 0) return 'unknown';
  if (cm < config.planningClearanceCm) return 'blocked';
  if (cm < config.planningClearanceCm + 25) return 'constrained';
  return 'free';
}

class WorldState {
  constructor() {
    this.reset();
  }

  reset() {
    this.timestamp = new Date().toISOString();
    this.observed = { frontDistanceCm: -1 };
    this.inferred = { zones: { front: 'unknown', left: 'unknown', right: 'unknown' } };
    this.scan = [];
    this.estimatedPose = { x: 0, y: 0, heading: 0, confidence: 1 };
    this.robotState = 'idle';
    this.emergencyStop = false;
    this.moving = false;
    this.lastAction = null;
    this.bestDirection = null;
  }

  updateFromTelemetry(msg) {
    this.timestamp = new Date().toISOString();

    if (msg.type === 'distance' && Number.isFinite(msg.value)) {
      this.observed.frontDistanceCm = msg.value;
      this.inferred.zones.front = classifyDistance(msg.value);

      if (msg.value > 0 && msg.value < config.firmwareEmergencyCm) {
        this.robotState = 'emergency';
        this.emergencyStop = true;
      } else if (this.robotState === 'emergency' && msg.value >= config.firmwareEmergencyCm) {
        this.robotState = 'idle';
        this.emergencyStop = false;
      }
    }

    if (msg.type === 'state') {
      this.moving = !!msg.moving;
      this.emergencyStop = !!msg.emergencyStop;
      if (msg.emergencyStop) {
        this.robotState = 'emergency';
      } else if (msg.moving) {
        this.robotState = 'moving';
      } else if (this.robotState !== 'blocked') {
        this.robotState = 'idle';
      }
    }

    if (msg.type === 'event' && msg.event === 'emergency_stop') {
      this.robotState = 'emergency';
      this.emergencyStop = true;
    }
  }

  setScan(scanResults) {
    this.scan = scanResults;
    const byAngle = Object.fromEntries(scanResults.map((r) => [r.angle, r.distance]));

    const left = byAngle[-60] ?? byAngle[-30] ?? -1;
    const front = byAngle[0] ?? this.observed.frontDistanceCm;
    const right = byAngle[60] ?? byAngle[30] ?? -1;

    this.inferred.zones.left = classifyDistance(left);
    this.inferred.zones.front = classifyDistance(front);
    this.inferred.zones.right = classifyDistance(right);
    this.observed.frontDistanceCm = front;

    const best = scanResults.reduce(
      (acc, r) => (r.distance > acc.distance ? r : acc),
      { angle: 0, distance: -1 },
    );
    this.bestDirection =
      best.distance >= 0
        ? { angle: best.angle, distance: best.distance, label: angleToLabel(best.angle) }
        : null;

    // Sensing reduces uncertainty
    this.estimatedPose.confidence = Math.min(1, this.estimatedPose.confidence + 0.08);
  }

  /** Dead-reckoning for visualization/memory only — never used for safety decisions. */
  updateEstimatedPoseFromAction(action) {
    const rad = (this.estimatedPose.heading * Math.PI) / 180;

    if (action.type === 'drive') {
      const avgSpeed = (Math.abs(action.speedL) + Math.abs(action.speedR)) / 2;
      const forward = action.speedL > 0 && action.speedR > 0;
      const backward = action.speedL < 0 && action.speedR < 0;
      const distanceCm = action.durationMs * config.cmPerMs * (avgSpeed / 255);

      if (forward) {
        this.estimatedPose.x += Math.cos(rad) * distanceCm;
        this.estimatedPose.y += Math.sin(rad) * distanceCm;
      } else if (backward) {
        this.estimatedPose.x -= Math.cos(rad) * distanceCm;
        this.estimatedPose.y -= Math.sin(rad) * distanceCm;
      }
      this.estimatedPose.confidence = Math.max(0.25, this.estimatedPose.confidence - 0.04);
    }

    if (action.type === 'turn') {
      const sign = action.direction === 'left' ? -1 : 1;
      this.estimatedPose.heading = normalizeHeading(this.estimatedPose.heading + sign * action.angleDeg);
      this.estimatedPose.confidence = Math.max(0.25, this.estimatedPose.confidence - 0.02);
    }
  }

  setLastAction(action) {
    this.lastAction = { ...action, timestamp: new Date().toISOString() };
  }

  snapshot() {
    return {
      timestamp: this.timestamp,
      observed: { ...this.observed },
      inferred: { zones: { ...this.inferred.zones } },
      scan: [...this.scan],
      estimatedPose: { ...this.estimatedPose },
      robotState: this.robotState,
      emergencyStop: this.emergencyStop,
      moving: this.moving,
      lastAction: this.lastAction,
      bestDirection: this.bestDirection,
      safetyTiers: {
        planningClearanceCm: config.planningClearanceCm,
        safetySupervisorCm: config.safetySupervisorCm,
        firmwareEmergencyCm: config.firmwareEmergencyCm,
      },
    };
  }

  /** Back-compat accessor used internally */
  get zones() {
    return this.inferred.zones;
  }

  get distance() {
    return { front: this.observed.frontDistanceCm };
  }

  get pose() {
    return this.estimatedPose;
  }
}

function normalizeHeading(deg) {
  let h = deg % 360;
  if (h < 0) h += 360;
  return h;
}

function angleToLabel(angle) {
  if (angle <= -30) return 'left';
  if (angle >= 30) return 'right';
  return 'front';
}

module.exports = { WorldState, classifyDistance, angleToLabel };
