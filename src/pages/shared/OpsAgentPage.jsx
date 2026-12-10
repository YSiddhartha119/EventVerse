import React from 'react';
import OpsAgentWidget from '../../components/OpsAgentWidget';

const CAPABILITIES = [
  {
    icon: '👥',
    title: 'View Teams & Leads',
    description: 'Check team names, team leads, and member rosters.',
    mode: 'Instant',
    roles: ['organizer', 'team_lead', 'volunteer'],
  },
  {
    icon: '📅',
    title: 'Check Schedule & Tasks',
    description: 'Search upcoming sessions, venues, and assigned teams.',
    mode: 'Instant',
    roles: ['organizer', 'team_lead', 'volunteer'],
  },
  {
    icon: '🙋',
    title: 'Find Available Volunteers',
    description: 'Spot idle volunteers and detect overlapping schedules.',
    mode: 'Instant',
    roles: ['organizer', 'team_lead', 'volunteer'],
  },
  {
    icon: '💬',
    title: 'Summarize Channel Chat',
    description: 'Catch up on recent messages in a team or organizer room.',
    mode: 'Instant',
    roles: ['organizer', 'team_lead', 'volunteer'],
  },
  {
    icon: '🔄',
    title: 'Move Venues & Reassign Staff',
    description: 'Shift sessions to a new venue or move idle volunteers.',
    mode: 'Asks Approval',
    roles: ['organizer', 'team_lead'],
  },
  {
    icon: '✅',
    title: 'Create Tasks & Checklists',
    description: 'Add new schedule items or team checklists in one step.',
    mode: 'Asks Approval',
    roles: ['organizer', 'team_lead'],
  },
  {
    icon: '📢',
    title: 'Send Alerts & Announcements',
    description: 'Notify specific team rooms or broadcast to everyone.',
    mode: 'Asks Approval',
    roles: ['organizer', 'team_lead'],
  },
  {
    icon: '🟢',
    title: 'Update Your Availability',
    description: 'Mark yourself available, busy, or on break with a note.',
    mode: 'Asks Approval',
    roles: ['organizer', 'team_lead', 'volunteer'],
  },
];

const OpsAgentPage = ({ event }) => {
  return (
    <div>
      <div className="page-header">
        <div>
          <h1>ASTRA AI</h1>
          <p style={{ color: 'var(--text-secondary)' }}>
            Your event operations assistant — get instant answers or preview &amp; approve changes in one place.
          </p>
        </div>
      </div>

      <OpsAgentWidget event={event} />

      <div className="card">
        <h3>What ASTRA AI Can Do</h3>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1rem' }}>
          Questions are answered right away. Any action that updates schedules, teams, or messages always asks for your approval first.
        </p>

        <div className="ops-capability-grid">
          {CAPABILITIES.map(cap => {
            const allowed = cap.roles.includes(event.role);
            return (
              <div
                key={cap.title}
                className="ops-capability-card"
                style={{ opacity: allowed ? 1 : 0.55 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                  <strong>{cap.icon} {cap.title}</strong>
                  <span className={`ops-pill ${!allowed ? 'ops-pill-muted' : cap.mode === 'Instant' ? 'ops-pill-read' : 'ops-pill-pending'}`}>
                    {allowed ? cap.mode : 'Leads Only'}
                  </span>
                </div>
                <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: 0 }}>
                  {cap.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default OpsAgentPage;
