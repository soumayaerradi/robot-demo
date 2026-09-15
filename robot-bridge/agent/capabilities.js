const config = require('../lib/config');
const { angleToLabel } = require('./world-state');

function createCapabilities(robot, worldState, memory) {
  const speed = () => config.defaultMotorSpeed;

  async function stop() {
    await robot.stop();
    return { type: 'stop' };
  }

  async function moveForward(durationMs = 800, motorSpeed = speed(), strategy = 'balanced') {
    const startDist = robot.lastDistance;
    const front = worldState.observed.frontDistanceCm;

    if (strategy === 'conservative' && front >= 0 && front < config.planningClearanceCm) {
      return {
        type: 'drive',
        skipped: true,
        reason: `Conservative: front ${front}cm < planning clearance ${config.planningClearanceCm}cm`,
        blocked: true,
        finalDistance: front,
      };
    }

    await robot.drive(motorSpeed, motorSpeed, durationMs);
    const action = { type: 'drive', speedL: motorSpeed, speedR: motorSpeed, durationMs };
    worldState.updateEstimatedPoseFromAction(action);
    memory.recordAction(action);

    const dist = robot.lastDistance;
    return {
      type: 'drive',
      action,
      startDist,
      finalDistance: dist,
      blocked:
        robot.emergencyStop ||
        (dist >= 0 && dist < config.firmwareEmergencyCm),
      supervisorBlocked: dist >= 0 && dist < config.safetySupervisorCm,
    };
  }

  async function moveBackward(durationMs = 600, motorSpeed = speed()) {
    await robot.drive(-motorSpeed, -motorSpeed, durationMs);
    const action = { type: 'drive', speedL: -motorSpeed, speedR: -motorSpeed, durationMs };
    worldState.updateEstimatedPoseFromAction(action);
    memory.recordAction(action);
    return { type: 'drive', action, finalDistance: robot.lastDistance };
  }

  async function turnLeft(angleDeg = 30, motorSpeed = speed()) {
    await robot.turn('left', angleDeg, motorSpeed);
    const action = { type: 'turn', direction: 'left', angleDeg, speed: motorSpeed };
    worldState.updateEstimatedPoseFromAction(action);
    memory.recordAction(action);
    return { type: 'turn', action };
  }

  async function turnRight(angleDeg = 30, motorSpeed = speed()) {
    await robot.turn('right', angleDeg, motorSpeed);
    const action = { type: 'turn', direction: 'right', angleDeg, speed: motorSpeed };
    worldState.updateEstimatedPoseFromAction(action);
    memory.recordAction(action);
    return { type: 'turn', action };
  }

  async function readDistance() {
    const value = await robot.readDistance();
    worldState.updateFromTelemetry({ type: 'distance', value });
    return value;
  }

  async function scanSurroundings(angles = config.scanAngles, options = {}) {
    await stop();
    const sortedAngles = [...angles].sort((a, b) => a - b);
    const results = [];
    let currentAngle = 0;

    for (const targetAngle of sortedAngles) {
      const delta = targetAngle - currentAngle;
      if (delta !== 0) {
        const turnDir = delta < 0 ? 'left' : 'right';
        await robot.turn(turnDir, Math.abs(delta), speed());
        await new Promise((r) => setTimeout(r, 200));
        currentAngle = targetAngle;
      }
      const distance = await readDistance();
      results.push({ angle: targetAngle, distance });
      if (options.demoPacing) {
        await new Promise((r) => setTimeout(r, 400));
      }
    }

    if (currentAngle !== 0) {
      const returnDir = currentAngle < 0 ? 'right' : 'left';
      await robot.turn(returnDir, Math.abs(currentAngle), speed());
    }

    worldState.setScan(results);
    memory.recordEvent('scan_complete', { readings: results.length });

    if (options.demoPacing) {
      await new Promise((r) => setTimeout(r, config.demoScanPauseMs));
    }

    return {
      scan: results,
      zones: { ...worldState.inferred.zones },
      bestDirection: selectBestDirection(results),
    };
  }

  function selectBestDirection(scan = worldState.scan) {
    const valid = scan.filter((r) => r.distance >= 0);
    if (valid.length === 0) return null;
    const best = valid.reduce((a, b) => (b.distance > a.distance ? b : a));
    return { angle: best.angle, distance: best.distance, label: angleToLabel(best.angle) };
  }

  function classifyZones(scan) {
    worldState.setScan(scan);
    return worldState.inferred.zones;
  }

  function getRobotState() {
    return worldState.snapshot();
  }

  function skillToCommand(skillName, params = {}) {
    const motorSpeed = params.speed || speed();
    switch (skillName) {
      case 'moveForward':
        return { cmd: 'drive', speedL: motorSpeed, speedR: motorSpeed, durationMs: params.durationMs || 800 };
      case 'moveBackward':
        return { cmd: 'drive', speedL: -motorSpeed, speedR: -motorSpeed, durationMs: params.durationMs || 600 };
      case 'turnLeft':
        return { cmd: 'turn', direction: 'left', angleDeg: params.angleDeg || 30, speed: motorSpeed };
      case 'turnRight':
        return { cmd: 'turn', direction: 'right', angleDeg: params.angleDeg || 30, speed: motorSpeed };
      case 'stop':
        return { cmd: 'stop' };
      default:
        return null;
    }
  }

  return {
    stop,
    moveForward,
    moveBackward,
    turnLeft,
    turnRight,
    readDistance,
    scanSurroundings,
    selectBestDirection,
    classifyZones,
    getRobotState,
    skillToCommand,
  };
}

module.exports = { createCapabilities };
