/**
 * EventVerse Ops Agent — Scoped MCP-Compatible Tool Registry & RBAC Middleware
 *
 * All authorization checks execute deterministically using the verified JWT role
 * and event membership attached by backend middleware — never trusting LLM output
 * or user prompt claims.
 */

const VALID_VOLUNTEER_STATUSES = ['available', 'busy', 'on_break'];
const VALID_TASK_STATUSES = ['pending', 'in_progress', 'completed'];

export const ROLE_TOOL_PERMISSIONS = {
  organizer: {
    description: 'Full read/write access across all teams, venues, rooms, and global announcements.',
    allowedTools: [
      'get_room_members',
      'list_room_tasks',
      'find_idle_volunteers',
      'summarize_room_activity',
      'bulk_reassign_tasks',
      'create_task_checklist',
      'broadcast_room_alert',
      'update_volunteer_status',
    ],
  },
  team_lead: {
    description: 'Read/write scoped strictly to own team and own-team operational updates; read-only on organizer channel.',
    allowedTools: [
      'get_room_members',
      'list_room_tasks',
      'find_idle_volunteers',
      'summarize_room_activity',
      'bulk_reassign_tasks',
      'create_task_checklist',
      'broadcast_room_alert',
      'update_volunteer_status',
    ],
  },
  volunteer: {
    description: 'Read-only on own team schedule/chat plus self availability status updates.',
    allowedTools: [
      'get_room_members',
      'list_room_tasks',
      'find_idle_volunteers',
      'summarize_room_activity',
      'update_volunteer_status',
    ],
  },
};

export const TOOL_DEFINITIONS = [
  {
    name: 'get_room_members',
    kind: 'read',
    requiresApproval: false,
    allowedRoles: ['organizer', 'team_lead', 'volunteer'],
    description: 'List event team names, team leads, volunteers, and the organizer.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        teamName: { type: 'string', description: 'Optional team name filter.' },
        role: { type: 'string', enum: ['organizer', 'team_lead', 'volunteer'], description: 'Optional role filter.' },
      },
    },
  },
  {
    name: 'list_room_tasks',
    kind: 'read',
    requiresApproval: false,
    allowedRoles: ['organizer', 'team_lead', 'volunteer'],
    description: 'List sub-event tasks filtered by team name, venue, or keyword.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        teamName: { type: 'string', description: 'Optional team/room filter (case-insensitive).' },
        venueQuery: { type: 'string', description: 'Optional venue or location keyword (e.g., "Stage B").' },
        includeCompleted: { type: 'boolean', description: 'Include completed tasks (default true).' },
      },
    },
  },
  {
    name: 'find_idle_volunteers',
    kind: 'read',
    requiresApproval: false,
    allowedRoles: ['organizer', 'team_lead', 'volunteer'],
    description: 'Find volunteers currently available/idle in a team and flag anyone busy or overlapping.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        teamName: { type: 'string', description: 'Optional team name (e.g., "Logistics").' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD date to check schedule conflicts.' },
        startTime: { type: 'string', description: 'Optional HH:MM start time (24h).' },
        endTime: { type: 'string', description: 'Optional HH:MM end time (24h).' },
      },
    },
  },
  {
    name: 'summarize_room_activity',
    kind: 'read',
    requiresApproval: false,
    allowedRoles: ['organizer', 'team_lead', 'volunteer'],
    description: 'Read recent Socket.IO channel messages for a room and summarize operational updates.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        channel: { type: 'string', description: 'Room name ("organizer" or a team name).' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Number of recent messages to read (default 15).' },
      },
    },
  },
  {
    name: 'bulk_reassign_tasks',
    kind: 'write',
    requiresApproval: true,
    allowedRoles: ['organizer', 'team_lead'],
    description: 'Bulk-shift matching sub-event tasks to a new venue/team and optionally reassign idle volunteers.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        matchVenueOrTitle: { type: 'string', description: 'Keyword matching existing task venue, title, or description (e.g., "Stage B").' },
        sourceTeam: { type: 'string', description: 'Source team owning the tasks or idle volunteers (e.g., "Logistics").' },
        targetVenue: { type: 'string', description: 'New venue/location (e.g., "Auditorium 2").' },
        targetTeam: { type: 'string', description: 'New assigned team (e.g., "Stage" or "Setup").' },
        reassignVolunteerEmails: {
          type: 'array',
          items: { type: 'string' },
          description: 'Verified emails of idle volunteers to assign/move.',
        },
        requestedVolunteerCount: {
          type: 'integer',
          minimum: 0,
          description: 'Number of idle volunteers requested by user (used for shortfall conflict validation).',
        },
        date: { type: 'string', description: 'Optional target date (YYYY-MM-DD).' },
        startTime: { type: 'string', description: 'Optional target startTime (HH:MM).' },
        endTime: { type: 'string', description: 'Optional target endTime (HH:MM).' },
      },
    },
  },
  {
    name: 'create_task_checklist',
    kind: 'write',
    requiresApproval: true,
    allowedRoles: ['organizer', 'team_lead'],
    description: 'Create one or more sub-event tasks/checklist items assigned to a team and venue.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['tasks'],
      properties: {
        assignedTeam: { type: 'string', description: 'Team assigned to the checklist tasks.' },
        venue: { type: 'string', description: 'Venue/room for the tasks.' },
        date: { type: 'string', description: 'Date YYYY-MM-DD.' },
        startTime: { type: 'string', description: 'Start time HH:MM.' },
        endTime: { type: 'string', description: 'End time HH:MM.' },
        tasks: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: {
            type: 'object',
            required: ['title'],
            properties: {
              title: { type: 'string' },
              description: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    name: 'broadcast_room_alert',
    kind: 'write',
    requiresApproval: true,
    allowedRoles: ['organizer', 'team_lead'],
    description: 'Send live Socket.IO alert messages to specific team rooms and optionally publish an organizer announcement.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['rooms', 'message'],
      properties: {
        rooms: {
          type: 'array',
          minItems: 1,
          items: { type: 'string' },
          description: 'Target rooms (e.g., ["Logistics", "Stage"] or ["organizer"]).',
        },
        title: { type: 'string', description: 'Optional headline when creating an event-wide announcement.' },
        message: { type: 'string', description: 'Alert message body to broadcast.' },
        createAnnouncement: { type: 'boolean', description: 'Organizer-only flag to also post an event Announcement.' },
      },
    },
  },
  {
    name: 'update_volunteer_status',
    kind: 'write',
    requiresApproval: true,
    allowedRoles: ['organizer', 'team_lead', 'volunteer'],
    description: 'Update the calling user’s availability status (available, busy, on_break) and optionally post a check-in to their team room.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['status'],
      properties: {
        status: { type: 'string', enum: VALID_VOLUNTEER_STATUSES },
        taskId: { type: 'string', description: 'Optional sub-event task ID assigned to caller’s team to mark status.' },
        taskStatus: { type: 'string', enum: VALID_TASK_STATUSES },
        note: { type: 'string', description: 'Optional brief check-in note posted to caller’s team channel.' },
      },
    },
  },
];

const TOOL_MAP = Object.fromEntries(TOOL_DEFINITIONS.map(t => [t.name, t]));

export function getToolDefinition(name) {
  return TOOL_MAP[name] || null;
}

export function getPublicToolRegistry() {
  return {
    tools: TOOL_DEFINITIONS,
    permissions: ROLE_TOOL_PERMISSIONS,
  };
}

/**
 * Resolve a team name case-insensitively against known teams on the event,
 * preserving canonical capitalization if found.
 */
export function resolveCanonicalTeamName(event, rawTeam, extraTeams = []) {
  const trimmed = String(rawTeam || '').trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase() === 'organizer') return 'organizer';

  const candidates = new Set();
  for (const m of event?.members || []) {
    if (m.teamName) candidates.add(m.teamName.trim());
  }
  for (const t of extraTeams || []) {
    if (t) candidates.add(String(t).trim());
  }

  const lower = trimmed.toLowerCase();
  for (const existing of candidates) {
    if (existing.toLowerCase() === lower) return existing;
  }
  // Partial match only when unambiguous (e.g. "Stage" -> "Stage Crew")
  const prefixMatches = [...candidates].filter(c => c.toLowerCase().startsWith(lower));
  if (prefixMatches.length === 1) return prefixMatches[0];
  return trimmed;
}

function parseMinutes(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return null;
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function timesOverlap(startA, endA, startB, endB) {
  const sA = parseMinutes(startA);
  const eA = parseMinutes(endA);
  const sB = parseMinutes(startB);
  const eB = parseMinutes(endB);
  if (sA === null || sB === null) return false;
  const endAResolved = eA !== null ? eA : sA + 60;
  const endBResolved = eB !== null ? eB : sB + 60;
  return sA < endBResolved && sB < endAResolved;
}

/**
 * Deterministic RBAC wrapper. Every tool call MUST pass this gate before
 * running or entering an approval card.
 */
export function checkToolPermission(toolName, args = {}, ctx) {
  const toolDef = getToolDefinition(toolName);
  if (!toolDef) {
    return {
      allowed: false,
      code: 'UNKNOWN_TOOL',
      reason: `Unknown tool "${toolName}".`,
      escalationTarget: 'Organizer',
    };
  }

  const role = ctx.eventRole;
  const ownTeam = String(ctx.teamName || '').trim();
  const ownTeamLower = ownTeam.toLowerCase();

  if (!toolDef.allowedRoles.includes(role)) {
    return {
      allowed: false,
      code: 'PERMISSION_DENIED',
      reason: `Role "${role}" is not permitted to invoke "${toolName}".`,
      escalationTarget: role === 'volunteer' ? 'Team Lead or Organizer' : 'Organizer',
    };
  }

  if (role === 'organizer') {
    return { allowed: true };
  }

  if (role === 'volunteer') {
    if (toolName === 'get_room_members' || toolName === 'list_room_tasks' || toolName === 'find_idle_volunteers') {
      const requested = resolveCanonicalTeamName(ctx.event, args.teamName);
      if (requested && requested.toLowerCase() !== ownTeamLower) {
        return {
          allowed: false,
          code: 'PERMISSION_DENIED',
          reason: `Volunteers can only inspect "${ownTeam || 'their own'}" team, not "${requested}".`,
          escalationTarget: 'Team Lead or Organizer',
        };
      }
    }

    if (toolName === 'summarize_room_activity') {
      const ch = resolveCanonicalTeamName(ctx.event, args.channel || ownTeam);
      if (!ch || ch === 'organizer' || ch.toLowerCase() !== ownTeamLower) {
        return {
          allowed: false,
          code: 'PERMISSION_DENIED',
          reason: `Volunteers cannot access the "${ch || 'organizer'}" channel; access is restricted to "${ownTeam}".`,
          escalationTarget: 'Team Lead or Organizer',
        };
      }
    }

    return { allowed: true };
  }

  if (role === 'team_lead') {
    if (toolName === 'get_room_members' || toolName === 'list_room_tasks' || toolName === 'find_idle_volunteers') {
      const requested = resolveCanonicalTeamName(ctx.event, args.teamName);
      if (requested && requested.toLowerCase() !== ownTeamLower) {
        return {
          allowed: false,
          code: 'PERMISSION_DENIED',
          reason: `Team Leads can only inspect "${ownTeam}", not "${requested}".`,
          escalationTarget: 'Organizer',
        };
      }
    }

    if (toolName === 'summarize_room_activity') {
      const ch = resolveCanonicalTeamName(ctx.event, args.channel || ownTeam);
      if (ch !== 'organizer' && ch.toLowerCase() !== ownTeamLower) {
        return {
          allowed: false,
          code: 'PERMISSION_DENIED',
          reason: `Team Leads cannot read messages from another team room ("${ch}").`,
          escalationTarget: 'Organizer',
        };
      }
    }

    if (toolName === 'bulk_reassign_tasks') {
      const src = resolveCanonicalTeamName(ctx.event, args.sourceTeam);
      const tgt = resolveCanonicalTeamName(ctx.event, args.targetTeam);
      if (src && src.toLowerCase() !== ownTeamLower) {
        return {
          allowed: false,
          code: 'PERMISSION_DENIED',
          reason: `Team Leads cannot modify tasks/volunteers owned by "${src}" (your team is "${ownTeam}").`,
          escalationTarget: 'Organizer',
        };
      }
      if (tgt && tgt.toLowerCase() !== ownTeamLower) {
        return {
          allowed: false,
          code: 'PERMISSION_DENIED',
          reason: `Team Leads cannot transfer tasks or volunteers into another team ("${tgt}").`,
          escalationTarget: 'Organizer',
        };
      }
      if (Array.isArray(args.reassignVolunteerEmails) && args.reassignVolunteerEmails.length > 0) {
        const ownEmails = new Set(
          (ctx.event?.members || [])
            .filter(m => m.role === 'volunteer' && String(m.teamName || '').toLowerCase() === ownTeamLower)
            .map(m => String(m.email || '').toLowerCase())
        );
        const foreign = args.reassignVolunteerEmails.filter(e => !ownEmails.has(String(e).toLowerCase()));
        if (foreign.length > 0) {
          return {
            allowed: false,
            code: 'PERMISSION_DENIED',
            reason: `Team Leads can only assign volunteers belonging to "${ownTeam}". Cross-team transfer blocked (${foreign.join(', ')}).`,
            escalationTarget: 'Organizer',
          };
        }
      }
    }

    if (toolName === 'create_task_checklist') {
      const assigned = resolveCanonicalTeamName(ctx.event, args.assignedTeam || ownTeam);
      if (assigned && assigned.toLowerCase() !== ownTeamLower) {
        return {
          allowed: false,
          code: 'PERMISSION_DENIED',
          reason: `Team Leads can only create checklist tasks for "${ownTeam}", not "${assigned}".`,
          escalationTarget: 'Organizer',
        };
      }
    }

    if (toolName === 'broadcast_room_alert') {
      if (args.createAnnouncement) {
        return {
          allowed: false,
          code: 'PERMISSION_DENIED',
          reason: 'Only Organizers can publish event-wide announcements.',
          escalationTarget: 'Organizer',
        };
      }
      const rooms = Array.isArray(args.rooms) ? args.rooms : [];
      for (const r of rooms) {
        const canonical = resolveCanonicalTeamName(ctx.event, r);
        if (canonical === 'organizer' || canonical.toLowerCase() !== ownTeamLower) {
          return {
            allowed: false,
            code: 'PERMISSION_DENIED',
            reason: `Team Leads can only broadcast alerts to "${ownTeam}", not "${canonical}".`,
            escalationTarget: 'Organizer',
          };
        }
      }
    }

    return { allowed: true };
  }

  return {
    allowed: false,
    code: 'PERMISSION_DENIED',
    reason: `Unrecognized role "${role}".`,
    escalationTarget: 'Organizer',
  };
}

export function validateToolArgs(toolName, args = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { valid: false, error: 'Tool arguments must be a JSON object.' };
  }

  if (toolName === 'create_task_checklist') {
    if (!Array.isArray(args.tasks) || args.tasks.length === 0) {
      return { valid: false, error: 'create_task_checklist requires at least one task.' };
    }
    if (args.tasks.length > 10) {
      return { valid: false, error: 'create_task_checklist supports at most 10 tasks per batch.' };
    }
    for (const item of args.tasks) {
      if (!item || !String(item.title || '').trim()) {
        return { valid: false, error: 'Every checklist task must have a non-empty title.' };
      }
    }
  }

  if (toolName === 'broadcast_room_alert') {
    if (!Array.isArray(args.rooms) || args.rooms.length === 0) {
      return { valid: false, error: 'broadcast_room_alert requires at least one target room.' };
    }
    if (!String(args.message || '').trim()) {
      return { valid: false, error: 'broadcast_room_alert requires a non-empty message.' };
    }
  }

  if (toolName === 'update_volunteer_status') {
    if (!VALID_VOLUNTEER_STATUSES.includes(args.status)) {
      return { valid: false, error: `Status must be one of: ${VALID_VOLUNTEER_STATUSES.join(', ')}.` };
    }
    if (args.taskStatus && !VALID_TASK_STATUSES.includes(args.taskStatus)) {
      return { valid: false, error: `taskStatus must be one of: ${VALID_TASK_STATUSES.join(', ')}.` };
    }
  }

  if (toolName === 'bulk_reassign_tasks') {
    const hasShift = Boolean(args.targetVenue || args.targetTeam || args.matchVenueOrTitle);
    const hasVols = Array.isArray(args.reassignVolunteerEmails) && args.reassignVolunteerEmails.length > 0;
    const requestedCount = Number(args.requestedVolunteerCount || 0);
    if (!hasShift && !hasVols && requestedCount === 0) {
      return { valid: false, error: 'bulk_reassign_tasks requires a target venue/team or volunteers to reassign.' };
    }
  }

  return { valid: true };
}

async function runGetRoomMembers(args, ctx) {
  const { Event, User } = ctx.models;
  const freshEvent = await Event.findById(ctx.event._id);
  const owner = User ? await User.findById(freshEvent.ownerId).select('name email') : null;

  let effectiveTeam = resolveCanonicalTeamName(freshEvent, args.teamName);
  if (ctx.eventRole !== 'organizer' && !effectiveTeam) {
    effectiveTeam = ctx.teamName;
  }

  const members = (freshEvent.members || []).filter(m => {
    if (effectiveTeam && String(m.teamName || '').toLowerCase() !== effectiveTeam.toLowerCase()) return false;
    if (args.role && m.role !== args.role) return false;
    return true;
  });

  const teamNames = [...new Set(members.map(m => String(m.teamName || '').trim()).filter(Boolean))].sort();
  const teams = teamNames.map(name => {
    const leads = members.filter(m => m.role === 'team_lead' && String(m.teamName || '').trim() === name);
    const vols = members.filter(m => m.role === 'volunteer' && String(m.teamName || '').trim() === name);
    return {
      teamName: name,
      teamLeads: leads.map(l => ({ name: l.name, email: l.email })),
      volunteers: vols.map(v => ({ name: v.name, email: v.email, availabilityStatus: v.availabilityStatus || 'available' })),
    };
  });

  return {
    scopedTeam: effectiveTeam || 'ALL',
    organizer: ctx.eventRole === 'organizer' || !args.role || args.role === 'organizer'
      ? { name: owner?.name || 'Organizer', email: owner?.email || '' }
      : null,
    totalTeams: teams.length,
    totalMembers: members.length + (ctx.eventRole === 'organizer' ? 1 : 0),
    teams,
  };
}

async function runListRoomTasks(args, ctx) {
  const { SubEvent } = ctx.models;
  const all = await SubEvent.find({ eventId: ctx.event._id }).sort({ date: 1, startTime: 1 });
  const subEventTeams = all.map(s => s.assignedTeam).filter(Boolean);

  let effectiveTeam = resolveCanonicalTeamName(ctx.event, args.teamName, subEventTeams);
  if (ctx.eventRole !== 'organizer' && !effectiveTeam) {
    effectiveTeam = ctx.teamName;
  }

  const venueQ = String(args.venueQuery || '').trim().toLowerCase();
  const includeCompleted = args.includeCompleted !== false;

  const filtered = all.filter(se => {
    if (!includeCompleted && se.status === 'completed') return false;
    if (effectiveTeam) {
      const assigned = String(se.assignedTeam || '').trim().toLowerCase();
      if (ctx.eventRole === 'volunteer') {
        if (assigned && assigned !== effectiveTeam.toLowerCase()) return false;
      } else if (assigned !== effectiveTeam.toLowerCase()) {
        return false;
      }
    }
    if (venueQ) {
      const haystack = `${se.venue || ''} ${se.title || ''} ${se.description || ''}`.toLowerCase();
      if (!haystack.includes(venueQ)) return false;
    }
    return true;
  });

  return {
    total: filtered.length,
    scopedTeam: effectiveTeam || 'ALL',
    tasks: filtered.map(se => ({
      id: ctx.sid(se),
      title: se.title,
      description: se.description,
      venue: se.venue || '',
      date: se.date || '',
      startTime: se.startTime || '',
      endTime: se.endTime || '',
      assignedTeam: se.assignedTeam || '',
      status: se.status || 'pending',
      assignedVolunteers: se.assignedVolunteers || [],
    })),
  };
}

async function runFindIdleVolunteers(args, ctx) {
  const { SubEvent } = ctx.models;
  const allTasks = await SubEvent.find({ eventId: ctx.event._id });
  const subEventTeams = allTasks.map(s => s.assignedTeam).filter(Boolean);

  let effectiveTeam = resolveCanonicalTeamName(ctx.event, args.teamName, subEventTeams);
  if (ctx.eventRole !== 'organizer' && !effectiveTeam) {
    effectiveTeam = ctx.teamName;
  }

  const members = (ctx.event?.members || []).filter(m => {
    if (m.role !== 'volunteer') return false;
    if (effectiveTeam && String(m.teamName || '').toLowerCase() !== effectiveTeam.toLowerCase()) return false;
    return true;
  });

  const targetDate = String(args.date || '').trim();
  const targetStart = String(args.startTime || '').trim();
  const targetEnd = String(args.endTime || '').trim();

  const idle = [];
  const busy = [];

  for (const m of members) {
    const emailLower = String(m.email || '').toLowerCase();
    const explicitBusy = m.availabilityStatus === 'busy' || m.availabilityStatus === 'on_break';

    const overlappingTasks = allTasks.filter(t => {
      if (t.status === 'completed') return false;
      const directlyAssigned = (t.assignedVolunteers || []).some(v => String(v).toLowerCase() === emailLower);
      const teamAssigned = t.assignedTeam && String(t.assignedTeam).toLowerCase() === String(m.teamName || '').toLowerCase();
      if (!directlyAssigned && !teamAssigned) return false;
      if (targetDate && targetStart) {
        return t.date === targetDate && timesOverlap(t.startTime, t.endTime, targetStart, targetEnd);
      }
      // Without an explicit time slot, direct task assignment marks busy while general team presence stays idle unless marked busy
      return directlyAssigned;
    });

    const record = {
      id: ctx.sid(m.userId),
      name: m.name,
      email: m.email,
      teamName: m.teamName || '',
      availabilityStatus: m.availabilityStatus || 'available',
      conflictingTasks: overlappingTasks.map(t => `${t.title} (${t.startTime || 'TBA'})`),
    };

    if (explicitBusy || overlappingTasks.length > 0) {
      busy.push(record);
    } else {
      idle.push(record);
    }
  }

  return {
    scopedTeam: effectiveTeam || 'ALL',
    idleCount: idle.length,
    busyCount: busy.length,
    idleVolunteers: idle,
    busyVolunteers: busy,
  };
}

async function runSummarizeRoomActivity(args, ctx) {
  const { Message } = ctx.models;
  const limit = Math.min(50, Math.max(1, Number(args.limit || 15)));
  const rawChannel = args.channel || (ctx.eventRole === 'organizer' ? 'organizer' : ctx.teamName);
  const channel = resolveCanonicalTeamName(ctx.event, rawChannel);
  const isOrg = !channel || channel === 'organizer';

  const query = { eventId: ctx.event._id, teamName: isOrg ? null : channel };
  const msgs = await Message.find(query).sort({ createdAt: -1 }).limit(limit);
  const ordered = msgs.reverse();

  const participants = [...new Set(ordered.map(m => `${m.senderName} (${m.senderRole})`))];
  const recentHighlights = ordered.slice(-6).map(m => ({
    sender: m.senderName,
    role: m.senderRole,
    text: m.text,
    createdAt: m.createdAt,
  }));

  const digest = ordered.length === 0
    ? `No recent messages in the ${isOrg ? 'Organizer' : channel} channel.`
    : `${ordered.length} recent message(s) in ${isOrg ? 'Organizer' : channel} from ${participants.join(', ')}. Latest: "${ordered[ordered.length - 1].senderName}: ${ordered[ordered.length - 1].text}"`;

  return {
    channel: isOrg ? 'organizer' : channel,
    messageCount: ordered.length,
    participants,
    digest,
    recentHighlights,
  };
}

function findMatchingTasks(allTasks, args, srcTeam) {
  const query = String(args.matchVenueOrTitle || '').trim().toLowerCase();
  const isPureVolunteerReassign =
    !query &&
    !args.targetVenue &&
    (Boolean(args.reassignVolunteerEmails?.length) || Number(args.requestedVolunteerCount || 0) > 0);

  if (isPureVolunteerReassign) return [];
  if (!query && !srcTeam) return [];

  return allTasks.filter(se => {
    if (query) {
      const hay = `${se.venue || ''} ${se.title || ''} ${se.description || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
      if (srcTeam && !args.reassignVolunteerEmails?.length && Number(args.requestedVolunteerCount || 0) === 0) {
        if (String(se.assignedTeam || '').toLowerCase() !== srcTeam.toLowerCase()) return false;
      }
      return true;
    }
    return String(se.assignedTeam || '').toLowerCase() === srcTeam.toLowerCase();
  });
}

/**
 * Dry-run preview + deterministic conflict detector for write actions.
 */
export async function previewWriteAction(toolName, args, ctx) {
  const { SubEvent, Event } = ctx.models;
  const freshEvent = await Event.findById(ctx.event._id);
  const allTasks = await SubEvent.find({ eventId: freshEvent._id });
  const subEventTeams = allTasks.map(s => s.assignedTeam).filter(Boolean);
  const conflicts = [];
  const dbMutations = [];
  const socketEvents = [];

  if (toolName === 'bulk_reassign_tasks') {
    const srcTeam = resolveCanonicalTeamName(freshEvent, args.sourceTeam, subEventTeams);
    const tgtVenue = String(args.targetVenue || '').trim();
    const tgtTeam = resolveCanonicalTeamName(freshEvent, args.targetTeam, subEventTeams);
    const matchingTasks = findMatchingTasks(allTasks, args, srcTeam);

    if ((args.matchVenueOrTitle || args.targetVenue) && matchingTasks.length === 0) {
      conflicts.push(
        `No existing tasks matched "${args.matchVenueOrTitle || args.sourceTeam}". Nothing will be moved unless matching tasks are created first.`
      );
    }

    // Check venue/time overlaps if moving to targetVenue
    if (tgtVenue && matchingTasks.length > 0) {
      for (const moved of matchingTasks) {
        const clash = allTasks.find(other =>
          ctx.sid(other) !== ctx.sid(moved) &&
          String(other.venue || '').toLowerCase() === tgtVenue.toLowerCase() &&
          other.date === (args.date || moved.date) &&
          timesOverlap(args.startTime || moved.startTime, args.endTime || moved.endTime, other.startTime, other.endTime)
        );
        if (clash) {
          conflicts.push(
            `Schedule overlap at "${tgtVenue}": "${moved.title}" overlaps with "${clash.title}" (${clash.startTime}-${clash.endTime}).`
          );
        }
      }
      dbMutations.push(
        `Update ${matchingTasks.length} SubEvent(s) (${matchingTasks.map(t => t.title).join(', ')}) -> venue="${tgtVenue}"${tgtTeam ? `, assignedTeam="${tgtTeam}"` : ''}`
      );
      socketEvents.push(`subevent:updated x${matchingTasks.length} -> room ${ctx.sid(freshEvent)}`);
    } else if (tgtTeam && matchingTasks.length > 0) {
      dbMutations.push(
        `Reassign ${matchingTasks.length} SubEvent(s) to team "${tgtTeam}"`
      );
      socketEvents.push(`subevent:updated x${matchingTasks.length} -> room ${ctx.sid(freshEvent)}`);
    }

    const emails = Array.isArray(args.reassignVolunteerEmails) ? args.reassignVolunteerEmails : [];
    const requestedCount = Number(args.requestedVolunteerCount || 0);
    if (requestedCount > 0 && emails.length < requestedCount) {
      conflicts.push(
        `Volunteer shortfall: requested ${requestedCount} idle volunteer(s) from "${srcTeam || 'team'}", but only ${emails.length} idle volunteer(s) available.`
      );
    }

    // Check double-booking for explicitly selected volunteers
    for (const email of emails) {
      const busyTask = allTasks.find(t =>
        t.status !== 'completed' &&
        (t.assignedVolunteers || []).some(v => String(v).toLowerCase() === String(email).toLowerCase()) &&
        matchingTasks.some(m => m.date && m.date === t.date && timesOverlap(m.startTime, m.endTime, t.startTime, t.endTime))
      );
      if (busyTask) {
        conflicts.push(`Double-booking conflict: volunteer ${email} is already assigned to "${busyTask.title}" (${busyTask.startTime}-${busyTask.endTime}).`);
      }
    }

    if (emails.length > 0) {
      const destTeam = tgtTeam || srcTeam || 'Setup';
      dbMutations.push(
        `Reassign ${emails.length} volunteer(s) (${emails.join(', ')}) to team "${destTeam}"`
      );
    }

    return {
      label: 'Bulk Reassign Tasks & Volunteers',
      summary: dbMutations.join(' | ') || 'No matching records to update.',
      dbMutations,
      socketEvents,
      conflicts,
      matchingTaskIds: matchingTasks.map(t => ctx.sid(t)),
    };
  }

  if (toolName === 'create_task_checklist') {
    const team = resolveCanonicalTeamName(freshEvent, args.assignedTeam || ctx.teamName, subEventTeams);
    const venue = String(args.venue || '').trim();
    const date = String(args.date || new Date().toISOString().split('T')[0]);
    const startTime = String(args.startTime || '17:00');
    const endTime = String(args.endTime || '18:00');

    for (const existing of allTasks) {
      if (
        venue &&
        String(existing.venue || '').toLowerCase() === venue.toLowerCase() &&
        existing.date === date &&
        timesOverlap(startTime, endTime, existing.startTime, existing.endTime)
      ) {
        conflicts.push(`Venue overlap at "${venue}" on ${date}: "${existing.title}" (${existing.startTime}-${existing.endTime}).`);
      }
    }

    dbMutations.push(
      `Insert ${args.tasks.length} SubEvent checklist item(s) for team "${team || 'Unassigned'}"${venue ? ` at "${venue}"` : ''}`
    );
    socketEvents.push(`subevent:created x${args.tasks.length} -> room ${ctx.sid(freshEvent)}`);

    return {
      label: 'Create Task Checklist',
      summary: dbMutations[0],
      dbMutations,
      socketEvents,
      conflicts,
    };
  }

  if (toolName === 'broadcast_room_alert') {
    const rooms = (args.rooms || []).map(r => resolveCanonicalTeamName(freshEvent, r, subEventTeams));
    dbMutations.push(`Insert ${rooms.length} Message(s) to room(s): ${rooms.join(', ')}`);
    socketEvents.push(`message:new x${rooms.length} -> rooms [${rooms.join(', ')}]`);
    if (args.createAnnouncement) {
      dbMutations.push(`Insert 1 event-wide Announcement ("${args.title || 'Ops Update'}")`);
      socketEvents.push(`announcement:new -> room ${ctx.sid(freshEvent)}`);
    }

    return {
      label: 'Broadcast Room Alert',
      summary: `Send "${args.message.slice(0, 80)}${args.message.length > 80 ? '...' : ''}" to ${rooms.join(', ')}`,
      dbMutations,
      socketEvents,
      conflicts,
    };
  }

  if (toolName === 'update_volunteer_status') {
    dbMutations.push(`Update caller (${ctx.user.email}) availabilityStatus -> "${args.status}"`);
    if (args.note && ctx.teamName) {
      dbMutations.push(`Post check-in note to "${ctx.teamName}" room`);
      socketEvents.push(`message:new -> room "${ctx.teamName}"`);
    }
    return {
      label: 'Update Self Availability Status',
      summary: dbMutations.join(' | '),
      dbMutations,
      socketEvents,
      conflicts,
    };
  }

  return { label: toolName, summary: '', dbMutations, socketEvents, conflicts };
}

async function runBulkReassignTasks(args, ctx) {
  const { Event, SubEvent } = ctx.models;
  const freshEvent = await Event.findById(ctx.event._id);
  const allTasks = await SubEvent.find({ eventId: freshEvent._id });
  const subEventTeams = allTasks.map(s => s.assignedTeam).filter(Boolean);

  const srcTeam = resolveCanonicalTeamName(freshEvent, args.sourceTeam, subEventTeams);
  const tgtVenue = String(args.targetVenue || '').trim();
  const tgtTeam = resolveCanonicalTeamName(freshEvent, args.targetTeam, subEventTeams);
  const matchingTasks = findMatchingTasks(allTasks, args, srcTeam);

  const updatedTasks = [];
  const socketEventsEmitted = [];
  const emails = Array.isArray(args.reassignVolunteerEmails) ? args.reassignVolunteerEmails : [];

  for (const task of matchingTasks) {
    if (tgtVenue) task.venue = tgtVenue;
    if (tgtTeam) task.assignedTeam = tgtTeam;
    if (args.date) task.date = args.date;
    if (args.startTime) task.startTime = args.startTime;
    if (args.endTime) task.endTime = args.endTime;
    if (emails.length > 0) {
      const merged = new Set([...(task.assignedVolunteers || []), ...emails]);
      task.assignedVolunteers = [...merged];
    }
    await task.save();
    const out = ctx.subEventOut(task);
    updatedTasks.push(out);
    if (ctx.io) {
      ctx.io.to(ctx.sid(freshEvent)).emit('subevent:updated', out);
      socketEventsEmitted.push({ event: 'subevent:updated', id: out.id });
    }
  }

  const reassignedVolunteers = [];
  if (emails.length > 0) {
    const destTeam = tgtTeam || srcTeam;
    const emailSet = new Set(emails.map(e => String(e).toLowerCase()));
    let touched = false;
    for (const member of freshEvent.members) {
      if (emailSet.has(String(member.email || '').toLowerCase())) {
        if (destTeam) member.teamName = destTeam;
        member.availabilityStatus = 'assigned';
        touched = true;
        reassignedVolunteers.push({ email: member.email, name: member.name, newTeam: member.teamName });
      }
    }
    if (touched) {
      await freshEvent.save();
    }
  }

  if (ctx.myCache) {
    ctx.myCache.del(`dashboard_data_${freshEvent._id}`);
  }

  return {
    updatedTaskCount: updatedTasks.length,
    updatedTasks,
    reassignedVolunteerCount: reassignedVolunteers.length,
    reassignedVolunteers,
    socketEventsEmitted,
  };
}

async function runCreateTaskChecklist(args, ctx) {
  const { Event, SubEvent } = ctx.models;
  const freshEvent = await Event.findById(ctx.event._id);
  const existingTasks = await SubEvent.find({ eventId: freshEvent._id });
  const subEventTeams = existingTasks.map(s => s.assignedTeam).filter(Boolean);

  const team = resolveCanonicalTeamName(freshEvent, args.assignedTeam || ctx.teamName, subEventTeams);
  const venue = String(args.venue || '').trim();
  const date = String(args.date || new Date().toISOString().split('T')[0]);
  const startTime = String(args.startTime || '17:00');
  const endTime = String(args.endTime || '18:00');

  const created = [];
  const socketEventsEmitted = [];
  for (const item of args.tasks) {
    const se = await SubEvent.create({
      eventId: freshEvent._id,
      title: String(item.title).trim(),
      description: String(item.description || '').trim(),
      venue,
      date,
      startTime,
      endTime,
      assignedTeam: team,
      status: 'pending',
    });
    const out = ctx.subEventOut(se);
    created.push(out);
    if (ctx.io) {
      ctx.io.to(ctx.sid(freshEvent)).emit('subevent:created', out);
      socketEventsEmitted.push({ event: 'subevent:created', id: out.id });
    }
  }

  if (ctx.myCache) {
    ctx.myCache.del(`dashboard_data_${freshEvent._id}`);
  }

  return { createdCount: created.length, created, socketEventsEmitted };
}

async function runBroadcastRoomAlert(args, ctx) {
  const { Event, Message, Announcement, SubEvent } = ctx.models;
  const freshEvent = await Event.findById(ctx.event._id);
  const existingTasks = await SubEvent.find({ eventId: freshEvent._id });
  const subEventTeams = existingTasks.map(s => s.assignedTeam).filter(Boolean);

  const uniqueRooms = [];
  const seen = new Set();
  for (const rawRoom of args.rooms) {
    const canonical = resolveCanonicalTeamName(freshEvent, rawRoom, subEventTeams);
    const key = canonical.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      uniqueRooms.push(canonical);
    }
  }

  const emittedMessages = [];
  const socketEventsEmitted = [];

  for (const room of uniqueRooms) {
    const isOrg = room === 'organizer';
    const msg = await Message.create({
      eventId: freshEvent._id,
      teamName: isOrg ? null : room,
      senderId: ctx.user._id,
      senderName: ctx.user.name,
      senderRole: ctx.eventRole,
      text: String(args.message).trim(),
    });
    const out = ctx.messageOut(msg);
    emittedMessages.push(out);
    if (ctx.io) {
      ctx.io.to(ctx.sid(freshEvent)).emit('message:new', out);
      socketEventsEmitted.push({ event: 'message:new', room, id: out.id });
    }
  }

  let createdAnnouncement = null;
  if (args.createAnnouncement) {
    const ann = await Announcement.create({
      eventId: freshEvent._id,
      title: String(args.title || 'Ops Agent Broadcast').trim(),
      body: String(args.message).trim(),
      authorId: ctx.user._id,
      authorName: ctx.user.name,
    });
    createdAnnouncement = ctx.announcementOut(ann);
    if (ctx.io) {
      ctx.io.to(ctx.sid(freshEvent)).emit('announcement:new', createdAnnouncement);
      socketEventsEmitted.push({ event: 'announcement:new', id: createdAnnouncement.id });
    }
  }

  if (ctx.myCache) {
    ctx.myCache.del(`dashboard_data_${freshEvent._id}`);
  }

  return {
    roomsNotified: uniqueRooms,
    messageCount: emittedMessages.length,
    emittedMessages,
    createdAnnouncement,
    socketEventsEmitted,
  };
}

async function runUpdateVolunteerStatus(args, ctx) {
  const { Event, SubEvent, Message } = ctx.models;
  const freshEvent = await Event.findById(ctx.event._id);
  const member = freshEvent.members.find(m => ctx.sid(m.userId) === ctx.sid(ctx.user));
  const socketEventsEmitted = [];

  if (member) {
    member.availabilityStatus = args.status;
    await freshEvent.save();
  }

  let updatedTask = null;
  if (args.taskId && args.taskStatus) {
    const task = await SubEvent.findOne({ _id: args.taskId, eventId: freshEvent._id });
    if (task && (ctx.eventRole === 'organizer' || !task.assignedTeam || task.assignedTeam === ctx.teamName)) {
      task.status = args.taskStatus;
      await task.save();
      updatedTask = ctx.subEventOut(task);
      if (ctx.io) {
        ctx.io.to(ctx.sid(freshEvent)).emit('subevent:updated', updatedTask);
        socketEventsEmitted.push({ event: 'subevent:updated', id: updatedTask.id });
      }
    }
  }

  let noteMessage = null;
  if (args.note && ctx.teamName) {
    const msg = await Message.create({
      eventId: freshEvent._id,
      teamName: ctx.teamName,
      senderId: ctx.user._id,
      senderName: ctx.user.name,
      senderRole: ctx.eventRole,
      text: `[Status: ${args.status}] ${String(args.note).trim()}`,
    });
    noteMessage = ctx.messageOut(msg);
    if (ctx.io) {
      ctx.io.to(ctx.sid(freshEvent)).emit('message:new', noteMessage);
      socketEventsEmitted.push({ event: 'message:new', room: ctx.teamName, id: noteMessage.id });
    }
  }

  if (ctx.myCache) {
    ctx.myCache.del(`dashboard_data_${freshEvent._id}`);
  }

  return {
    userEmail: ctx.user.email,
    availabilityStatus: args.status,
    updatedTask,
    noteMessage,
    socketEventsEmitted,
  };
}

const TOOL_EXECUTORS = {
  get_room_members: runGetRoomMembers,
  list_room_tasks: runListRoomTasks,
  find_idle_volunteers: runFindIdleVolunteers,
  summarize_room_activity: runSummarizeRoomActivity,
  bulk_reassign_tasks: runBulkReassignTasks,
  create_task_checklist: runCreateTaskChecklist,
  broadcast_room_alert: runBroadcastRoomAlert,
  update_volunteer_status: runUpdateVolunteerStatus,
};

/**
 * Execute any tool behind deterministic RBAC + schema validation + latency tracing.
 */
export async function executeToolWithRbac(toolName, args = {}, ctx) {
  const startedAt = Date.now();
  const perm = checkToolPermission(toolName, args, ctx);
  if (!perm.allowed) {
    return {
      status: 'PERMISSION_DENIED',
      code: perm.code,
      error: perm.reason,
      escalationTarget: perm.escalationTarget,
      latencyMs: Date.now() - startedAt,
    };
  }

  const validation = validateToolArgs(toolName, args);
  if (!validation.valid) {
    return {
      status: 'VALIDATION_ERROR',
      code: 'VALIDATION_ERROR',
      error: validation.error,
      latencyMs: Date.now() - startedAt,
    };
  }

  const executor = TOOL_EXECUTORS[toolName];
  const data = await executor(args, ctx);
  return {
    status: 'OK',
    data,
    latencyMs: Date.now() - startedAt,
  };
}
