import React, { useState } from 'react';
import { api } from '../lib/api';

const STATUS_BADGE = {
  pending_approval: { label: 'Pending Approval', cls: 'ops-pill-pending' },
  executed: { label: 'Executed', cls: 'ops-pill-executed' },
  blocked: { label: 'Blocked by Guardrails', cls: 'ops-pill-blocked' },
  rejected: { label: 'Rejected', cls: 'ops-pill-muted' },
  expired: { label: 'Expired (5m TTL)', cls: 'ops-pill-muted' },
  read_only: { label: 'Read Only', cls: 'ops-pill-read' },
};

function getRolePresets(event) {
  const team = event.teamName || 'Stage Crew';
  if (event.role === 'organizer') {
    return [
      {
        label: 'Rain Contingency Plan',
        prompt:
          'Heavy rain at 5 PM: shift all outdoor Stage B tasks to Auditorium 2, reassign 3 idle Logistics volunteers to setup, and broadcast an update to the Logistics and Stage rooms.',
      },
      {
        label: 'Stage Setup Checklist',
        prompt:
          'Create a 3-item checklist for Stage Crew: sound check, lighting calibration, and barricade check.',
      },
      {
        label: 'Audit Idle Volunteers',
        prompt: 'Which volunteers are idle right now and summarize organizer channel activity?',
      },
    ];
  }
  if (event.role === 'team_lead') {
    return [
      {
        label: 'Catch Up + Team Checklist',
        prompt: `Summarize recent ${team} activity and create a checklist for check-in desk, mic test, and runner dispatch.`,
      },
      {
        label: 'Find Idle Volunteers',
        prompt: `Which volunteers are idle in ${team} right now?`,
      },
    ];
  }
  return [
    {
      label: 'Tasks + Status Check-In',
      prompt: 'Show my team tasks and mark my status as busy at Registration Desk.',
    },
    {
      label: 'Team Room Digest',
      prompt: `Summarize recent ${team} activity.`,
    },
  ];
}

export const AgentTraceDrawer = ({ trace, idempotencyKey, defaultOpen = false }) => {
  const [open, setOpen] = useState(defaultOpen);
  if (!trace) return null;

  const steps = trace.steps || [];
  const tokens = trace.tokenUsage || {};

  return (
    <div>
      <button
        type="button"
        className="ops-trace-toggle"
        onClick={() => setOpen(prev => !prev)}
        aria-expanded={open}
      >
        <span>
          🔍 Agent Trace ({steps.length} step{steps.length === 1 ? '' : 's'} · {trace.totalLatencyMs ?? 0} ms ·{' '}
          {trace.provider || 'hybrid-deterministic'})
        </span>
        <span>{open ? 'Hide ▲' : 'Inspect ▼'}</span>
      </button>

      {open && (
        <div className="ops-trace-drawer" data-testid="agent-trace-drawer">
          <div className="ops-trace-meta">
            <span>
              <strong>Model:</strong> {trace.model || 'rule-assisted-nl-planner'}
            </span>
            <span>
              <strong>Tokens:</strong> {tokens.totalTokens ?? 0} ({tokens.promptTokens ?? 0} in /{' '}
              {tokens.completionTokens ?? 0} out)
            </span>
            <span>
              <strong>Total Latency:</strong> {trace.totalLatencyMs ?? 0} ms
            </span>
            {idempotencyKey && (
              <span>
                <strong>Idempotency Key:</strong> {idempotencyKey.slice(0, 12)}…
              </span>
            )}
            {trace.fallbackReason && (
              <span>
                <strong>Fallback:</strong> {trace.fallbackReason}
              </span>
            )}
          </div>

          {steps.length === 0 ? (
            <p style={{ color: '#9ca3af' }}>No tool calls recorded.</p>
          ) : (
            steps.map(s => (
              <div key={`${s.step}-${s.tool}`} className="ops-trace-step">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <span>
                    <strong>#{s.step}</strong> [{String(s.phase || 'step').toUpperCase()}] <code>{s.tool}</code>
                  </span>
                  <span>
                    <span
                      className={`ops-pill ${
                        s.status === 'OK' || s.status === 'EXECUTED' || s.status === 'PASSED_VALIDATION'
                          ? 'ops-pill-executed'
                          : s.status === 'PERMISSION_DENIED' || s.status === 'CONFLICT_BLOCKED'
                          ? 'ops-pill-blocked'
                          : 'ops-pill-pending'
                      }`}
                    >
                      {s.status}
                    </span>{' '}
                    <span style={{ color: '#9ca3af' }}>{s.latencyMs ?? 0} ms</span>
                  </span>
                </div>
                {s.observationSummary && (
                  <div style={{ marginTop: '0.35rem', color: '#e5e7eb' }}>{s.observationSummary}</div>
                )}
                {s.guardrailReason && (
                  <div style={{ marginTop: '0.3rem', color: '#fca5a5' }}>Guardrail: {s.guardrailReason}</div>
                )}
                <pre>{JSON.stringify(s.args || {}, null, 2)}</pre>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

const OpsAgentWidget = ({ event, onPlanExecuted, compact = false }) => {
  const [goal, setGoal] = useState('');
  const [planning, setPlanning] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState(null);
  const [replayNotice, setReplayNotice] = useState(false);

  const presets = getRolePresets(event);

  const handlePlan = async (e) => {
    e.preventDefault();
    if (!goal.trim()) return;
    setPlanning(true);
    setError('');
    setReplayNotice(false);
    try {
      const res = await api(`/events/${event.id}/agent/plan`, {
        method: 'POST',
        body: JSON.stringify({ goal }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate plan');
      setPlan(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setPlanning(false);
    }
  };

  const handleApprove = async () => {
    if (!plan || deciding) return;
    setDeciding(true);
    setError('');
    try {
      const res = await api(`/events/${event.id}/agent/plans/${plan.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ idempotencyKey: plan.idempotencyKey }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to execute plan');
      setPlan(data.plan);
      setReplayNotice(Boolean(data.idempotentReplay));
      if (onPlanExecuted) onPlanExecuted(data.plan);
    } catch (err) {
      setError(err.message);
    } finally {
      setDeciding(false);
    }
  };

  const handleReject = async () => {
    if (!plan || deciding) return;
    setDeciding(true);
    setError('');
    try {
      const res = await api(`/events/${event.id}/agent/plans/${plan.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Rejected by operator in UI' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to reject plan');
      setPlan(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setDeciding(false);
    }
  };

  const badge = plan ? STATUS_BADGE[plan.status] || STATUS_BADGE.read_only : null;

  return (
    <div className="ops-agent-card" data-testid="ops-agent-widget">
      <div className="ops-agent-header">
        <div>
          <div className="ops-agent-title-row">
            <h3 style={{ margin: 0 }}>⚡ Ops Agent Command Bar</h3>
            <span className="ops-pill ops-pill-read">
              JWT Scope: {event.role === 'team_lead' ? `Team Lead (${event.teamName})` : event.role}
            </span>
          </div>
          {!compact && (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginTop: '0.3rem' }}>
              Controlled loop: Read live state → Validate conflicts &amp; JWT RBAC → Preview Action Plan → Execute on approval.
            </p>
          )}
        </div>
      </div>

      {error && <div className="error-msg">{error}</div>}

      <form onSubmit={handlePlan} className="ops-command-form">
        <input
          type="text"
          className="form-control ops-command-input"
          aria-label="Operational goal"
          placeholder="Type an operational goal (e.g., Shift Stage B tasks to Auditorium 2, reassign 3 idle Logistics volunteers...)"
          value={goal}
          onChange={e => setGoal(e.target.value)}
        />
        <button type="submit" className="btn btn-primary" disabled={planning || !goal.trim()}>
          {planning ? 'Planning…' : 'Plan Workflow'}
        </button>
      </form>

      <div className="ops-presets">
        {presets.map(p => (
          <button
            key={p.label}
            type="button"
            className="ops-preset-btn"
            onClick={() => setGoal(p.prompt)}
          >
            {p.label}
          </button>
        ))}
      </div>

      {plan && (
        <div className="ops-plan-card" data-testid="ops-action-plan-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <div>
              <strong>Action Plan</strong>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginTop: '0.2rem' }}>{plan.summary}</p>
            </div>
            {badge && <span className={`ops-pill ${badge.cls}`}>{badge.label}</span>}
          </div>

          {plan.readSnapshots?.activity?.digest && (
            <div className="ops-alert-box ops-pill-read" style={{ textTransform: 'none', fontWeight: 400, display: 'block' }}>
              <strong>Channel Digest ({plan.readSnapshots.activity.channel}):</strong>{' '}
              {plan.readSnapshots.activity.digest}
            </div>
          )}

          {plan.conflicts?.length > 0 && (
            <div className="ops-alert-box ops-alert-warning" data-testid="ops-conflicts-alert">
              <strong>Conflict &amp; Boundary Checks:</strong>
              <ul className="ops-mutation-list">
                {plan.conflicts.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </div>
          )}

          {plan.blockedActions?.length > 0 && (
            <div className="ops-alert-box ops-alert-danger" data-testid="ops-guardrail-blocks">
              <strong>RBAC / Safety Guardrails Blocked Action(s):</strong>
              <ul className="ops-mutation-list">
                {plan.blockedActions.map((b, idx) => (
                  <li key={idx}>
                    <code>{b.tool}</code> [{b.code}]: {b.reason}{' '}
                    {b.escalationTarget && <em>(Escalate to: {b.escalationTarget})</em>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {plan.proposedActions?.length > 0 && (
            <div className="ops-plan-actions-list">
              {plan.proposedActions.map(action => (
                <div key={action.actionId} className="ops-action-item">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <strong>{action.label}</strong>
                    <code>{action.tool}</code>
                  </div>
                  <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                    {action.description}
                  </p>
                  {(action.preview?.dbMutations?.length > 0 || action.preview?.socketEvents?.length > 0) && (
                    <ul className="ops-mutation-list">
                      {(action.preview?.dbMutations || []).map((m, i) => (
                        <li key={`db-${i}`}>DB: {m}</li>
                      ))}
                      {(action.preview?.socketEvents || []).map((s, i) => (
                        <li key={`sock-${i}`}>Socket.IO: {s}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}

          {plan.status === 'executed' && (
            <div className="ops-alert-box ops-alert-success" data-testid="ops-executed-banner">
              <strong>Executed safely</strong> by {plan.approvedBy}
              {replayNotice ? ' (idempotent replay — duplicate mutations prevented)' : ''}. Affected caches invalidated
              and Socket.IO updates emitted.
            </div>
          )}

          {plan.status === 'pending_approval' && (
            <div className="ops-plan-footer">
              <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                Zero DB writes run until confirmed. Expires at{' '}
                {plan.expiresAt ? new Date(plan.expiresAt).toLocaleTimeString() : '5m'}.
              </span>
              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button type="button" className="btn btn-danger btn-sm" onClick={handleReject} disabled={deciding}>
                  Reject
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleApprove} disabled={deciding}>
                  {deciding ? 'Executing…' : 'Approve & Execute'}
                </button>
              </div>
            </div>
          )}

          <AgentTraceDrawer trace={plan.trace} idempotencyKey={plan.idempotencyKey} />
        </div>
      )}
    </div>
  );
};

export default OpsAgentWidget;
