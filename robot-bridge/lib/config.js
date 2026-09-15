require('dotenv').config();

module.exports = {
  wsPort: Number(process.env.WS_PORT) || 8080,
  tcpPort: Number(process.env.TCP_PORT) || 1337,
  httpPort: Number(process.env.HTTP_PORT) || 3000,

  // Motion calibration — tune on venue floor (visualization/memory only, NOT safety)
  msPerDegree: Number(process.env.MS_PER_DEGREE) || 18,
  cmPerMs: Number(process.env.CM_PER_MS) || 0.05,

  defaultMotorSpeed: Number(process.env.DEFAULT_MOTOR_SPEED) || 180,
  maxMotorSpeed: Number(process.env.MAX_MOTOR_SPEED) || 153,

  // Three-tier safety hierarchy
  planningClearanceCm: Number(process.env.PLANNING_CLEARANCE_CM) || 30,
  safetySupervisorCm: Number(process.env.SAFETY_SUPERVISOR_CM) || 20,
  firmwareEmergencyCm: Number(process.env.FIRMWARE_EMERGENCY_CM) || 15,

  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4.1-mini',

  scanAngles: [-60, -30, 0, 30, 60],
  exploreDurationMs: Number(process.env.EXPLORE_DURATION_MS) || 60000,
  skillTimeoutMs: Number(process.env.SKILL_TIMEOUT_MS) || 30000,

  // Demo pacing — slow first scan so audience can read dashboard
  demoScanPauseMs: Number(process.env.DEMO_SCAN_PAUSE_MS) || 2500,
  demoStepPauseMs: Number(process.env.DEMO_STEP_PAUSE_MS) || 600,

  logsDir: process.env.LOGS_DIR || 'logs',
};
