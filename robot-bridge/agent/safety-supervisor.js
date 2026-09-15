const config = require('../lib/config');

function isForwardDrive(cmd) {
  return cmd && cmd.cmd === 'drive' && cmd.speedL > 0 && cmd.speedR > 0;
}

const POLICIES = [
  {
    id: 'no_forward_near_obstacle',
    layer: 'supervisor',
    check: (cmd, state) =>
      isForwardDrive(cmd) &&
      state.observed?.frontDistanceCm >= 0 &&
      state.observed.frontDistanceCm < config.safetySupervisorCm,
    reason: (state) =>
      `Safety Supervisor: FORWARD DENIED at ${state.observed.frontDistanceCm}cm (limit ${config.safetySupervisorCm}cm)`,
  },
  {
    id: 'max_speed_indoor',
    layer: 'supervisor',
    check: (cmd) => {
      if (!cmd || cmd.cmd !== 'drive') return false;
      return Math.max(Math.abs(cmd.speedL || 0), Math.abs(cmd.speedR || 0)) > config.maxMotorSpeed;
    },
    reason: () => `Speed exceeds indoor limit (${config.maxMotorSpeed})`,
  },
  {
    id: 'stop_on_emergency',
    layer: 'firmware',
    check: (_cmd, state) => state.emergencyStop === true,
    reason: (state) =>
      state.observed?.frontDistanceCm >= 0 && state.observed.frontDistanceCm < config.firmwareEmergencyCm
        ? `Firmware emergency stop at ${state.observed.frontDistanceCm}cm (hard limit ${config.firmwareEmergencyCm}cm)`
        : 'Firmware emergency stop active on robot',
  },
  {
    id: 'stop_if_disconnected',
    layer: 'supervisor',
    check: (_cmd, _state, conn) => !conn?.alive,
    reason: () => 'Robot disconnected',
  },
];

class SafetySupervisor {
  evaluate(command, worldState, connection) {
    const state = worldState.snapshot ? worldState.snapshot() : worldState;

    for (const policy of POLICIES) {
      if (policy.check(command, state, connection)) {
        return {
          allowed: false,
          policy: policy.id,
          layer: policy.layer,
          reason: policy.reason(state, connection),
        };
      }
    }

    return { allowed: true };
  }

  evaluateSkill(skillName, params, worldState, connection, toCommand) {
    const cmd = toCommand(skillName, params);
    if (!cmd) {
      return { allowed: true };
    }
    return this.evaluate(cmd, worldState, connection);
  }
}

module.exports = { SafetySupervisor, isForwardDrive };
