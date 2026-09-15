class ExecutionMonitor {
  evaluate(skillName, expected, observed) {
    if (observed.emergencyStop) {
      return {
        status: 'FAILED',
        reason: 'Emergency stop triggered',
        recommendedNext: 'retreatAndReroute',
      };
    }

    if (skillName === 'scanSurroundings') {
      const validReadings = (observed.scan || []).filter((r) => r.distance >= 0);
      if (validReadings.length < 3) {
        return {
          status: 'FAILED',
          reason: 'Insufficient scan readings',
          recommendedNext: 'scanSurroundings',
        };
      }
      return { status: 'SUCCESS', reason: 'Scan complete' };
    }

    if (skillName === 'moveForward' || skillName === 'moveTowardFreeSpace') {
      if (observed.firmwareStop || observed.emergencyStop) {
        return {
          status: 'FAILED',
          reason: 'Firmware emergency stop — physical safety layer',
          recommendedNext: 'retreatAndReroute',
        };
      }
      if (observed.blocked || observed.supervisorBlocked) {
        return {
          status: 'FAILED',
          reason: 'Path blocked during movement',
          recommendedNext: 'retreatAndReroute',
        };
      }
      if (expected.minDistanceCm && observed.finalDistance >= 0 && observed.finalDistance < expected.minDistanceCm) {
        return {
          status: 'FAILED',
          reason: `Stopped too close: ${observed.finalDistance}cm`,
          recommendedNext: 'retreatAndReroute',
        };
      }
      return { status: 'SUCCESS', reason: 'Movement complete' };
    }

    if (skillName === 'moveBackward') {
      return { status: 'SUCCESS', reason: 'Retreat complete' };
    }

    if (skillName === 'turnLeft' || skillName === 'turnRight') {
      return { status: 'SUCCESS', reason: 'Turn complete' };
    }

    if (skillName === 'retreatAndReroute') {
      if (observed.zones?.front === 'blocked' && observed.zones?.right === 'blocked' && observed.zones?.left === 'blocked') {
        return {
          status: 'FAILED',
          reason: 'Surrounded — no free direction',
          recommendedNext: 'scanSurroundings',
        };
      }
      return { status: 'SUCCESS', reason: 'Reroute path found' };
    }

    if (skillName === 'returnHome') {
      if (observed.blocked) {
        return {
          status: 'FAILED',
          reason: 'Blocked while returning home',
          recommendedNext: 'retreatAndReroute',
        };
      }
      return { status: 'SUCCESS', reason: 'Return step complete' };
    }

    if (skillName === 'stop') {
      return { status: 'SUCCESS', reason: 'Stopped' };
    }

    return { status: 'SUCCESS', reason: 'Skill completed' };
  }

  buildCriticReport(skillName, expected, observed, result) {
    return {
      skill: skillName,
      expected,
      observed,
      result: result.status,
      reason: result.reason,
      recommendedNext: result.recommendedNext || null,
      possibleCauses:
        result.status === 'FAILED'
          ? ['obstacle', 'incorrect heading', 'movement incomplete', 'sensor noise']
          : [],
    };
  }
}

module.exports = { ExecutionMonitor };
