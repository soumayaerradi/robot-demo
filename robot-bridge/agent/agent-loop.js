const fs = require('fs');
const path = require('path');
const config = require('../lib/config');
const { WorldState } = require('./world-state');
const { Memory } = require('./memory');
const { SafetySupervisor } = require('./safety-supervisor');
const { ExecutionMonitor } = require('./execution-monitor');
const { createCapabilities } = require('./capabilities');
const { createSkillRegistry } = require('./skills');
const { Planner } = require('./planner');

class AgentLoop {
  constructor(robot, broadcast) {
    this.robot = robot;
    this.broadcast = broadcast;
    this.worldState = new WorldState();
    this.memory = new Memory();
    this.safety = new SafetySupervisor();
    this.monitor = new ExecutionMonitor();
    this.planner = new Planner();

    this.capabilities = createCapabilities(robot, this.worldState, this.memory);
    const registry = createSkillRegistry(this.capabilities, this.worldState, this.memory);
    this.skills = registry.skills;
    this.skillCatalog = registry.catalog;

    this.running = false;
    this.aborted = false;
    this.phase = 'idle';
    this.goal = null;
    this.interpretedGoal = null;
    this.strategy = '';
    this.nextSkill = null;
    this.plan = [];
    this.planReasoning = '';
    this.currentSkill = null;
    this.safetyEvents = [];
    this.criticReports = [];
    this.lastExecution = null;
    this.distanceHistory = [];
    this.logStream = null;
    this.firstScanDone = false;

    robot.on('message', (msg) => {
      this.worldState.updateFromTelemetry(msg);
      if (msg.type === 'distance' && Number.isFinite(msg.value)) {
        this.distanceHistory.push(msg.value);
        if (this.distanceHistory.length > 20) this.distanceHistory.shift();
      }
      this.emitState();
    });
  }

  getState() {
    return {
      phase: this.phase,
      running: this.running,
      goal: this.goal,
      interpretedGoal: this.interpretedGoal,
      strategy: this.strategy,
      nextSkill: this.nextSkill,
      plan: this.plan,
      planReasoning: this.planReasoning,
      currentSkill: this.currentSkill,
      beliefState: this.worldState.snapshot(),
      memory: this.memory.snapshot(),
      safetyEvents: this.safetyEvents.slice(-10),
      criticReports: this.criticReports.slice(-5),
      lastExecution: this.lastExecution,
      distanceHistory: [...this.distanceHistory],
      robotConnected: this.robot.alive,
      plannerMode: this.planner.mode,
      plannerLabel: this.planner.modelLabel,
      plannerCall: this.planner.getLastCall(),
      safetyTiers: {
        planningClearanceCm: config.planningClearanceCm,
        safetySupervisorCm: config.safetySupervisorCm,
        firmwareEmergencyCm: config.firmwareEmergencyCm,
      },
    };
  }

  emitState(extra = {}) {
    this.broadcast({ type: 'agent', ...this.getState(), ...extra });
    this.logEvent({ type: 'state', ...this.getState(), ...extra });
  }

  openLog() {
    try {
      fs.mkdirSync(config.logsDir, { recursive: true });
      const file = path.join(config.logsDir, `session-${Date.now()}.jsonl`);
      this.logStream = fs.createWriteStream(file, { flags: 'a' });
      console.log(`Agent logging to ${file}`);
    } catch (err) {
      console.warn('Could not open log file:', err.message);
    }
  }

  logEvent(event) {
    if (this.logStream) {
      this.logStream.write(`${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`);
    }
  }

  closeLog() {
    if (this.logStream) {
      this.logStream.end();
      this.logStream = null;
    }
  }

  async startGoal(userGoal) {
    if (this.running) await this.stop();

    this.openLog();
    this.running = true;
    this.aborted = false;
    this.goal = userGoal;
    this.plan = [];
    this.safetyEvents = [];
    this.criticReports = [];
    this.lastExecution = null;
    this.distanceHistory = [];
    this.firstScanDone = false;
    this.memory.setHomePose(this.worldState.estimatedPose);

    this.phase = 'interpreting';
    this.emitState();

    this.interpretedGoal = await this.planner.interpretGoal(userGoal);
    this.emitState();

    if (this.interpretedGoal.confidence === 'low') {
      this.phase = 'needs_clarification';
      this.emitState({ clarificationNeeded: true });
      this.running = false;
      this.closeLog();
      return this.getState();
    }

    await this.runLoop();
    return this.getState();
  }

  async runPreset(preset) {
    const presets = {
      explore:
        'Explore this area. Try to cover free space while keeping a safe distance from obstacles. Never get closer than 30 cm if you can avoid it. If stuck, find another way.',
      conservative:
        'Explore the area, but be conservative. If you are uncertain, prefer scanning over moving.',
      aggressive:
        'Now be more aggressive. Cover more space, but never violate the safety constraints.',
      return: 'Stop exploring. Come back roughly toward where you started.',
      stop: 'Stop all movement immediately.',
    };
    return this.startGoal(presets[preset] || presets.explore);
  }

  skillContext() {
    return {
      aborted: () => this.aborted,
      strategy: this.interpretedGoal?.strategy || 'balanced',
      firstScan: !this.firstScanDone,
    };
  }

  async runLoop() {
    while (this.running && !this.aborted) {
      if (this.plan.length === 0) {
        await this.replan();
        if (this.plan.length === 0) break;
      }

      const step = this.plan.shift();
      this.currentSkill = step.skill;
      this.nextSkill = this.plan[0]?.skill || null;
      this.phase = 'executing';
      this.emitState({ executing: step });

      const skill = this.skills[step.skill];
      if (!skill) {
        this.phase = 'error';
        this.emitState({ error: `Unknown skill: ${step.skill}` });
        break;
      }

      const safetyCheck = this.safety.evaluateSkill(
        step.skill,
        step.params || {},
        this.worldState,
        this.robot,
        this.capabilities.skillToCommand,
      );

      if (!safetyCheck.allowed) {
        this.safetyEvents.push({
          skill: step.skill,
          ...safetyCheck,
          timestamp: new Date().toISOString(),
        });
        this.phase = 'safety_denied';
        this.emitState({ safetyDenied: safetyCheck });

        if (step.skill === 'moveForward' || step.skill === 'moveTowardFreeSpace') {
          this.plan.unshift({ skill: 'retreatAndReroute', params: {} });
          this.phase = 'replanning';
          this.emitState();
          continue;
        }
        continue;
      }

      let result;
      const expected = buildExpected(step);
      try {
        const timeoutMs =
          step.skill === 'exploreArea'
            ? (step.params?.durationMs || config.exploreDurationMs) + 10000
            : config.skillTimeoutMs;

        result = await Promise.race([
          skill.execute(step.params || {}, this.skillContext()),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Skill timeout: ${step.skill}`)), timeoutMs),
          ),
        ]);

        if (step.skill === 'scanSurroundings') this.firstScanDone = true;
      } catch (err) {
        result = { error: err.message, blocked: true };
      }

      this.worldState.setLastAction({ skill: step.skill, params: step.params, result });

      const observed = buildObserved(result, this.worldState);
      const evaluation = this.monitor.evaluate(step.skill, expected, observed);
      const critic = this.monitor.buildCriticReport(step.skill, expected, observed, evaluation);
      this.criticReports.push(critic);

      this.lastExecution = {
        skill: step.skill,
        expected,
        observed,
        result: evaluation.status,
        reason: evaluation.reason,
        critic,
      };

      if (result?.strategyUpdate) {
        this.strategy = result.strategyUpdate;
        this.planReasoning = result.strategyUpdate;
      }

      if (evaluation.status === 'FAILED') {
        this.memory.recordEvent('execution_failed', { skill: step.skill, reason: evaluation.reason });
        this.phase = 'replanning';
        this.emitState({ evaluation, critic, planInvalidated: true });

        if (evaluation.recommendedNext) {
          this.plan.unshift({ skill: evaluation.recommendedNext, params: { demoPacing: true } });
        } else {
          await this.replan();
        }
        continue;
      }

      this.memory.recordEvent('skill_complete', { skill: step.skill });
      this.phase = 'observe';
      this.emitState({ evaluation, critic });

      const terminalSkills = ['exploreArea', 'returnHome', 'stop'];
      if (evaluation.status === 'SUCCESS' && terminalSkills.includes(step.skill)) {
        break;
      }

      await new Promise((r) => setTimeout(r, 300));
    }

    this.phase = this.aborted ? 'aborted' : 'complete';
    this.currentSkill = null;
    this.nextSkill = null;
    this.running = false;
    this.emitState();
    this.closeLog();
  }

  async replan() {
    this.phase = 'planning';
    this.emitState();

    let newPlan = await this.planner.createPlan(
      this.goal,
      this.interpretedGoal,
      this.worldState,
      this.memory,
      this.skillCatalog,
    );

    const strategy = this.interpretedGoal?.strategy || 'balanced';
    if (!newPlan || !newPlan.plan?.length) {
      newPlan = this.planner.getFallbackPlan(this.interpretedGoal?.goalType || 'explore_area', strategy);
    }

    this.plan = [...newPlan.plan];
    this.strategy = newPlan.strategy || newPlan.reasoning || '';
    this.nextSkill = newPlan.nextSkill || this.plan[0]?.skill || null;
    this.planReasoning = newPlan.reason || newPlan.reasoning || '';
    this.phase = 'planned';
    this.emitState({ replanned: true });
  }

  async stop() {
    this.aborted = true;
    this.running = false;
    this.plan = [];
    try {
      await this.capabilities.stop();
    } catch {
      // ignore
    }
    this.phase = 'aborted';
    this.currentSkill = null;
    this.nextSkill = null;
    this.emitState();
    this.closeLog();
    return this.getState();
  }
}

function buildExpected(step) {
  if (step.skill === 'moveForward' || step.skill === 'moveTowardFreeSpace') {
    return {
      outcome: 'Continue moving while path remains clear',
      minDistanceCm: config.safetySupervisorCm,
    };
  }
  if (step.skill === 'scanSurroundings') {
    return { outcome: 'Acquire local distance readings', minReadings: 3 };
  }
  if (step.skill === 'retreatAndReroute') {
    return { outcome: 'Find alternative free sector' };
  }
  return { outcome: 'Skill completes successfully' };
}

function buildObserved(result, worldState) {
  const snap = worldState.snapshot();
  return {
    ...(result || {}),
    emergencyStop: worldState.emergencyStop,
    frontDistanceCm: snap.observed.frontDistanceCm,
    finalDistance: snap.observed.frontDistanceCm,
    zones: snap.inferred.zones,
    scan: snap.scan,
    blocked: result?.blocked || worldState.emergencyStop,
    firmwareStop:
      worldState.emergencyStop &&
      snap.observed.frontDistanceCm >= 0 &&
      snap.observed.frontDistanceCm < config.firmwareEmergencyCm,
  };
}

module.exports = { AgentLoop };
