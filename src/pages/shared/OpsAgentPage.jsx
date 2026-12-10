import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import OpsAgentWidget, { AgentTraceDrawer } from '../../components/OpsAgentWidget';
import Loading from '../../components/Loading';

const OpsAgentPage = ({ event }) => {
  const [traces, setTraces] = useState([]);
  const [registry, setRegistry] = useState({ tools: [], permissions: {} });
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    try {
      const [tracesRes, toolsRes] = await Promise.all([
        api(`/events/${event.id}/agent/traces`),
        api(`/events/${event.id}/agent/tools`),
      ]);
      const [tracesData, toolsData] = await Promise.all([tracesRes.json(), toolsRes.json()]);
      setTraces(Array.isArray(tracesData) ? tracesData : []);
      if (toolsData && Array.isArray(toolsData.tools)) {
        setRegistry(toolsData);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [event.id]);

  if (loading) return <Loading />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Ops Agent &amp; Audit Traces</h1>
          <p style={{ color: 'var(--text-secondary)' }}>
            Natural-language workflow orchestration with deterministic RBAC guardrails, approval gating, and full tool tracing.
          </p>
        </div>
      </div>

      <OpsAgentWidget event={event} onPlanExecuted={loadData} />

      <div className="card">
        <h3>Scoped Tool Registry ({registry.tools.length} Tools)</h3>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1rem' }}>
          Active Role Policy: <strong>{registry.permissions?.[event.role]?.description}</strong>
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.85rem' }}>
          {registry.tools.map(t => {
            const permitted = t.allowedRoles.includes(event.role);
            return (
              <div key={t.name} className="ops-action-item" style={{ opacity: permitted ? 1 : 0.6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                  <code>{t.name}</code>
                  <span className={`ops-pill ${t.kind === 'read' ? 'ops-pill-read' : 'ops-pill-pending'}`}>
                    {t.kind === 'read' ? 'Read' : 'Approval Gate'}
                  </span>
                </div>
                <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
                  {t.description}
                </p>
                <div style={{ marginTop: '0.45rem', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Allowed: {t.allowedRoles.join(', ')} {permitted ? '✓' : '(Restricted for your role)'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="card">
        <h3>Recent Execution Traces ({traces.length})</h3>
        {traces.length === 0 ? (
          <div className="empty-state">
            <p>No Ops Agent runs recorded yet. Submit a goal above to generate an action plan and trace.</p>
          </div>
        ) : (
          traces.map(tr => (
            <div key={tr.id} className="subevent-card" style={{ marginTop: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                <div>
                  <strong>{tr.goal}</strong>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                    Requested by {tr.userName} ({tr.userRole}) · {new Date(tr.createdAt).toLocaleString()}
                  </div>
                </div>
                <span className={`ops-pill ${tr.status === 'executed' ? 'ops-pill-executed' : tr.status === 'blocked' ? 'ops-pill-blocked' : 'ops-pill-muted'}`}>
                  {tr.status}
                </span>
              </div>
              <AgentTraceDrawer trace={tr.trace} idempotencyKey={tr.idempotencyKey} />
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default OpsAgentPage;
