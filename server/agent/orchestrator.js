import crypto from 'node:crypto';
import { runOpsAgentPlan } from './planner.js';
import { executeToolWithRbac } from '../tools/eventTools.js';

const PLAN_TTL_MS = 5 * 60 * 1000; // 5-minute approval window

/**
 * Create a new Ops Agent plan (Phases 1 & 2: Autonomous Read + Deterministic Guardrails).
 * Zero database mutations occur here; write tools sit in `pending_approval` until confirmed.
 */
export async function createAgentPlan({ goal, ctx, mode }) {
  const { AgentActionPlan } = ctx.models;
  const trimmedGoal = String(goal || '').trim();
  if (!trimmedGoal) {
    const err = new Error('Operational goal prompt is required.');
    err.statusCode = 400;
    throw err;
  }

  const result = await runOpsAgentPlan(trimmedGoal, ctx, { mode });
  const idempotencyKey = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + PLAN_TTL_MS);

  const doc = await AgentActionPlan.create({
    eventId: ctx.event._id,
    userId: ctx.user._id,
    userName: ctx.user.name,
    userRole: ctx.eventRole,
    userTeamName: ctx.teamName || '',
    goal: trimmedGoal,
    status: result.status,
    summary: result.summary,
    proposedActions: result.proposedActions,
    blockedActions: result.blockedActions,
    conflicts: result.conflicts,
    readSnapshots: result.readSnapshots,
    trace: result.trace,
    idempotencyKey,
    expiresAt,
  });

  return serializePlan(doc, ctx.sid);
}

/**
 * Phase 4: Execute an approved plan atomically with TTL + idempotency checks.
 * Uses `findOneAndUpdate` to lock `pending_approval -> executing` so duplicate or
 * concurrent "Approve" clicks can never duplicate tasks or Socket.IO alerts.
 */
export async function approveAgentPlan({ planId, idempotencyKey, ctx }) {
  const { AgentActionPlan } = ctx.models;
  const existing = await AgentActionPlan.findOne({ _id: planId, eventId: ctx.event._id });

  if (!existing) {
    const err = new Error('Action plan not found.');
    err.statusCode = 404;
    throw err;
  }

  if (ctx.sid(existing.userId) !== ctx.sid(ctx.user)) {
    const err = new Error('Only the user who generated this plan can approve it.');
    err.statusCode = 403;
    throw err;
  }

  // Idempotent replay: return previously executed result cleanly without re-running mutations
  if (existing.status === 'executed') {
    return { plan: serializePlan(existing, ctx.sid), idempotentReplay: true };
  }

  if (existing.status !== 'pending_approval') {
    const err = new Error(`Plan cannot be approved in status "${existing.status}".`);
    err.statusCode = 409;
    throw err;
  }

  if (idempotencyKey && idempotencyKey !== existing.idempotencyKey) {
    const err = new Error('Idempotency key mismatch for action plan.');
    err.statusCode = 409;
    throw err;
  }

  if (existing.expiresAt && new Date() > existing.expiresAt) {
    existing.status = 'expired';
    await existing.save();
    const err = new Error('Action plan expired after 5 minutes. Please generate a fresh plan.');
    err.statusCode = 410;
    throw err;
  }

  // Atomic state lock to prevent double execution under concurrent clicks
  const locked = await AgentActionPlan.findOneAndUpdate(
    {
      _id: existing._id,
      eventId: ctx.event._id,
      userId: ctx.user._id,
      status: 'pending_approval',
      expiresAt: { $gt: new Date() },
    },
    { $set: { status: 'executing' } },
    { new: true }
  );

  if (!locked) {
    const latest = await AgentActionPlan.findById(existing._id);
    if (latest?.status === 'executed') {
      return { plan: serializePlan(latest, ctx.sid), idempotentReplay: true };
    }
    const err = new Error('Action plan is already executing or no longer pending approval.');
    err.statusCode = 409;
    throw err;
  }

  const execStart = Date.now();
  const executionResults = [];
  const nextSteps = [...(locked.trace?.steps || [])];
  let anyBlocked = false;

  for (const action of locked.proposedActions) {
    const res = await executeToolWithRbac(action.tool, action.args, ctx);
    nextSteps.push({
      step: nextSteps.length + 1,
      phase: 'execute',
      tool: action.tool,
      args: action.args,
      status: res.status === 'OK' ? 'EXECUTED' : res.status,
      latencyMs: res.latencyMs,
      observationSummary: res.status === 'OK'
        ? JSON.stringify(res.data).slice(0, 220)
        : (res.error || 'Execution failed'),
      guardrailReason: res.status !== 'OK' ? res.error : undefined,
    });

    if (res.status !== 'OK') {
      anyBlocked = true;
    }

    executionResults.push({
      actionId: action.actionId,
      tool: action.tool,
      status: res.status,
      data: res.data || null,
      error: res.error || null,
      latencyMs: res.latencyMs,
    });
  }

  locked.status = anyBlocked && executionResults.every(r => r.status !== 'OK') ? 'blocked' : 'executed';
  locked.approvedBy = ctx.user.name;
  locked.approvedAt = new Date();
  locked.executionResults = executionResults;
  locked.trace = {
    ...(locked.trace || {}),
    totalLatencyMs: (locked.trace?.totalLatencyMs || 0) + (Date.now() - execStart),
    steps: nextSteps,
  };
  await locked.save();

  const serialized = serializePlan(locked, ctx.sid);
  if (ctx.io) {
    ctx.io.to(ctx.sid(ctx.event)).emit('agent:executed', {
      planId: serialized.id,
      userName: ctx.user.name,
      summary: serialized.summary,
    });
  }

  return { plan: serialized, idempotentReplay: false };
}

export async function rejectAgentPlan({ planId, reason, ctx }) {
  const { AgentActionPlan } = ctx.models;
  const plan = await AgentActionPlan.findOne({ _id: planId, eventId: ctx.event._id });
  if (!plan) {
    const err = new Error('Action plan not found.');
    err.statusCode = 404;
    throw err;
  }
  if (ctx.sid(plan.userId) !== ctx.sid(ctx.user)) {
    const err = new Error('Only the user who generated this plan can reject it.');
    err.statusCode = 403;
    throw err;
  }
  if (plan.status !== 'pending_approval') {
    const err = new Error(`Plan cannot be rejected in status "${plan.status}".`);
    err.statusCode = 409;
    throw err;
  }

  plan.status = 'rejected';
  plan.rejectedAt = new Date();
  plan.trace = {
    ...(plan.trace || {}),
    steps: [
      ...(plan.trace?.steps || []),
      {
        step: (plan.trace?.steps?.length || 0) + 1,
        phase: 'execute',
        tool: 'human_approval_gate',
        args: { decision: 'rejected', reason: reason || 'Rejected by user' },
        status: 'REJECTED',
        latencyMs: 0,
        observationSummary: 'User rejected proposed plan; zero database mutations executed.',
      },
    ],
  };
  await plan.save();
  return serializePlan(plan, ctx.sid);
}

export async function listAgentTraces({ ctx, limit = 20 }) {
  const { AgentActionPlan } = ctx.models;
  const query = { eventId: ctx.event._id };
  if (ctx.eventRole !== 'organizer') {
    query.userId = ctx.user._id;
  }
  const docs = await AgentActionPlan.find(query)
    .sort({ createdAt: -1 })
    .limit(Math.min(50, Math.max(1, Number(limit || 20))));
  return docs.map(d => serializePlan(d, ctx.sid));
}

export function serializePlan(doc, sid) {
  return {
    id: sid(doc),
    eventId: sid(doc.eventId),
    userId: sid(doc.userId),
    userName: doc.userName,
    userRole: doc.userRole,
    userTeamName: doc.userTeamName,
    goal: doc.goal,
    status: doc.status,
    summary: doc.summary,
    proposedActions: doc.proposedActions || [],
    blockedActions: doc.blockedActions || [],
    conflicts: doc.conflicts || [],
    readSnapshots: doc.readSnapshots || {},
    executionResults: doc.executionResults || [],
    trace: doc.trace || { steps: [] },
    idempotencyKey: doc.idempotencyKey,
    expiresAt: doc.expiresAt,
    approvedBy: doc.approvedBy || null,
    approvedAt: doc.approvedAt || null,
    rejectedAt: doc.rejectedAt || null,
    createdAt: doc.createdAt,
  };
}
