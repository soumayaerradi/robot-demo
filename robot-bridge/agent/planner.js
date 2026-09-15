const fs = require('fs');
const path = require('path');
const config = require('../lib/config');

const GOAL_SCHEMA = {
  type: 'object',
  properties: {
    goalType: {
      type: 'string',
      enum: ['explore_area', 'return_home', 'stop', 'custom'],
    },
    strategy: {
      type: 'string',
      enum: ['conservative', 'aggressive', 'balanced'],
    },
    objectives: { type: 'array', items: { type: 'string' } },
    constraints: { type: 'array', items: { type: 'string' } },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  },
  required: ['goalType', 'strategy', 'objectives', 'constraints', 'confidence'],
  additionalProperties: false,
};

const STRATEGY_SCHEMA = {
  type: 'object',
  properties: {
    strategy: { type: 'string' },
    nextSkill: { type: 'string' },
    plan: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          skill: { type: 'string' },
          params: { type: 'object', additionalProperties: true },
        },
        required: ['skill'],
        additionalProperties: false,
      },
    },
    reason: { type: 'string' },
  },
  required: ['strategy', 'nextSkill', 'plan', 'reason'],
  additionalProperties: false,
};

const FALLBACK_FILE = path.join(__dirname, 'demo-fallback-plan.json');

function buildFallbackPlans(strategy = 'balanced') {
  const exploreParams = { durationMs: config.exploreDurationMs, strategy };
  return {
    explore_area: {
      strategy: strategyLabel(strategy),
      nextSkill: 'scanSurroundings',
      plan: [
        { skill: 'scanSurroundings', params: { demoPacing: true } },
        { skill: 'exploreArea', params: exploreParams },
      ],
      reason: `Deterministic fallback: acquire local information first, then explore (${strategy})`,
      source: 'deterministic_fallback',
    },
    return_home: {
      strategy: 'Approximate return via action memory',
      nextSkill: 'returnHome',
      plan: [{ skill: 'returnHome', params: {} }],
      reason: 'Deterministic fallback: reverse believed action log (pose is estimated, not truth)',
      source: 'deterministic_fallback',
    },
    stop: {
      strategy: 'Stop all movement',
      nextSkill: 'stop',
      plan: [{ skill: 'stop', params: {} }],
      reason: 'Deterministic fallback: stop motors',
      source: 'deterministic_fallback',
    },
  };
}

let FALLBACK_PLANS = buildFallbackPlans();
try {
  const loaded = JSON.parse(fs.readFileSync(FALLBACK_FILE, 'utf8'));
  for (const [key, val] of Object.entries(loaded)) {
    FALLBACK_PLANS[key] = { ...FALLBACK_PLANS[key], ...val, source: 'deterministic_fallback' };
  }
} catch {
  // inline defaults
}

class Planner {
  constructor() {
    this.client = null;
    this.lastCall = null;
    if (config.openaiApiKey) {
      try {
        const OpenAI = require('openai');
        this.client = new OpenAI({ apiKey: config.openaiApiKey });
      } catch {
        console.warn('OpenAI SDK not available — using fallback plans only');
      }
    }
  }

  get mode() {
    return this.client ? 'gpt' : 'deterministic_fallback';
  }

  get modelLabel() {
    return this.client ? config.openaiModel : 'DETERMINISTIC FALLBACK';
  }

  getLastCall() {
    return this.lastCall;
  }

  async interpretGoal(userGoal) {
    const preset = detectPresetGoal(userGoal);
    if (preset) {
      this.lastCall = {
        input: { goal: userGoal },
        output: preset,
        source: preset.source || (this.client ? 'gpt' : 'deterministic_fallback'),
      };
      return preset;
    }

    if (!this.client) {
      const fallback = {
        goalType: 'custom',
        strategy: detectStrategy(userGoal),
        objectives: [userGoal],
        constraints: [
          'avoid collisions',
          `prefer ${config.planningClearanceCm}cm clearance`,
          `safety supervisor ${config.safetySupervisorCm}cm`,
        ],
        confidence: 'medium',
        source: 'deterministic_fallback',
      };
      this.lastCall = { input: { goal: userGoal }, output: fallback, source: 'deterministic_fallback' };
      return fallback;
    }

    try {
      const response = await this.client.chat.completions.create({
        model: config.openaiModel,
        messages: [
          {
            role: 'system',
            content: `Interpret goals for a proximity-sensor robot.
Goal types: explore_area, return_home, stop, custom.
Strategy: conservative (scan often, short moves), aggressive (longer moves while safe), balanced.
Planning prefers ${config.planningClearanceCm}cm clearance. Safety supervisor ${config.safetySupervisorCm}cm. Firmware emergency ${config.firmwareEmergencyCm}cm.`,
          },
          { role: 'user', content: userGoal },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'goal_interpretation', strict: true, schema: GOAL_SCHEMA },
        },
      });

      const result = { ...JSON.parse(response.choices[0].message.content), source: 'gpt' };
      this.lastCall = { input: { goal: userGoal }, output: result, source: 'gpt' };
      return result;
    } catch (err) {
      console.error('Goal interpretation failed:', err.message);
      const fallback = {
        goalType: 'custom',
        strategy: detectStrategy(userGoal),
        objectives: [userGoal],
        constraints: ['avoid collisions'],
        confidence: 'medium',
        source: 'deterministic_fallback',
      };
      this.lastCall = { input: { goal: userGoal }, output: fallback, source: 'deterministic_fallback', error: err.message };
      return fallback;
    }
  }

  async createPlan(userGoal, interpretedGoal, worldState, memory, skillCatalog) {
    const strategy = interpretedGoal.strategy || 'balanced';
    const fallbacks = buildFallbackPlans(strategy);

    if (interpretedGoal.goalType === 'return_home') {
      return this.wrapPlan(fallbacks.return_home);
    }
    if (interpretedGoal.goalType === 'stop') {
      return this.wrapPlan(fallbacks.stop);
    }

    const llmPlan = await this.planWithLlm(userGoal, interpretedGoal, worldState, memory, skillCatalog);
    if (llmPlan) return llmPlan;

    return this.wrapPlan(fallbacks.explore_area);
  }

  async planWithLlm(userGoal, interpretedGoal, worldState, memory, skillCatalog) {
    if (!this.client) return null;

    const belief = worldState.snapshot();
    const input = {
      goal: userGoal,
      interpretation: interpretedGoal,
      beliefState: {
        observed: belief.observed,
        inferred: belief.inferred,
        estimatedPose: belief.estimatedPose,
      },
      recentMemory: memory.getRecentEvents(5),
      availableSkills: skillCatalog.map((s) => s.name),
    };

    try {
      const response = await this.client.chat.completions.create({
        model: config.openaiModel,
        messages: [
          {
            role: 'system',
            content: `You shape robot STRATEGY, not motor commands.
Output a strategy description, next skill, and short skill plan.
Conservative: scanSurroundings often, short moveForward (400-500ms).
Aggressive: scan less, moveForward 1000-1200ms while front is free.
Always scan first when front is blocked. Use retreatAndReroute when stuck.`,
          },
          { role: 'user', content: JSON.stringify(input, null, 2) },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'strategy_plan', strict: true, schema: STRATEGY_SCHEMA },
        },
      });

      const raw = JSON.parse(response.choices[0].message.content);
      const plan = sanitizePlan(raw, skillCatalog, interpretedGoal.strategy);
      if (!plan) return null;

      plan.source = 'gpt';
      this.lastCall = {
        input,
        output: { strategy: raw.strategy, nextSkill: raw.nextSkill, reason: raw.reason, plan: raw.plan },
        source: 'gpt',
      };
      return plan;
    } catch (err) {
      console.error('Planning failed:', err.message);
      this.lastCall = { input, error: err.message, source: 'deterministic_fallback' };
      return null;
    }
  }

  wrapPlan(fallback) {
    this.lastCall = {
      input: this.lastCall?.input || {},
      output: {
        strategy: fallback.strategy,
        nextSkill: fallback.nextSkill,
        reason: fallback.reason,
        plan: fallback.plan,
      },
      source: 'deterministic_fallback',
    };
    return fallback;
  }

  getFallbackPlan(goalType, strategy = 'balanced') {
    const plans = buildFallbackPlans(strategy);
    return plans[goalType] || plans.explore_area;
  }
}

function detectStrategy(text) {
  const lower = text.toLowerCase();
  if (
    lower.includes('conservative') ||
    lower.includes('cautious') ||
    lower.includes('uncertain') ||
    lower.includes('prefer scanning') ||
    lower.includes('scanning over moving')
  ) {
    return 'conservative';
  }
  if (
    lower.includes('aggressive') ||
    lower.includes('cover more') ||
    lower.includes('more space') ||
    lower.includes('be bold')
  ) {
    return 'aggressive';
  }
  return 'balanced';
}

function strategyLabel(strategy) {
  if (strategy === 'conservative') return 'Acquire information first — scan often, move cautiously';
  if (strategy === 'aggressive') return 'Cover space efficiently while respecting safety limits';
  return 'Balance sensing and movement';
}

function detectPresetGoal(text) {
  const lower = text.toLowerCase();
  const strategy = detectStrategy(text);
  const baseConstraints = [
    'avoid collisions',
    `prefer ${config.planningClearanceCm}cm clearance`,
    `never violate safety supervisor (${config.safetySupervisorCm}cm)`,
  ];

  if (lower.includes('return') && (lower.includes('home') || lower.includes('start') || lower.includes('back'))) {
    return {
      goalType: 'return_home',
      strategy: 'balanced',
      objectives: ['return toward believed starting position'],
      constraints: baseConstraints,
      confidence: 'high',
      source: 'preset',
    };
  }
  if (lower.includes('stop') || lower.includes('ferma')) {
    return {
      goalType: 'stop',
      strategy: 'balanced',
      objectives: ['stop all movement'],
      constraints: [],
      confidence: 'high',
      source: 'preset',
    };
  }
  if (lower.includes('explore') || lower.includes('esplora')) {
    return {
      goalType: 'explore_area',
      strategy,
      objectives: ['explore reachable space', 'avoid obstacles', 'cover free area'],
      constraints: [...baseConstraints, 'find alternative if stuck'],
      confidence: 'high',
      source: 'preset',
    };
  }
  return null;
}

function sanitizePlan(raw, skillCatalog, strategy) {
  const validSkills = new Set(skillCatalog.map((s) => s.name));
  const steps = (raw.plan || []).filter((step) => validSkills.has(step.skill));
  if (steps.length === 0) return null;

  for (const step of steps) {
    if (step.skill === 'exploreArea') {
      step.params = { ...step.params, strategy: strategy || 'balanced' };
    }
    if (step.skill === 'scanSurroundings' && steps[0] === step) {
      step.params = { ...step.params, demoPacing: true };
    }
  }

  return {
    strategy: raw.strategy,
    nextSkill: raw.nextSkill,
    plan: steps,
    reasoning: raw.reason,
    reason: raw.reason,
  };
}

module.exports = { Planner, buildFallbackPlans };
