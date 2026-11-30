import request from 'supertest';
import { app } from '../../server/index.js';
import { connectTestDb, resetTestDb, disconnectTestDb, registerUser } from './helpers/testEnv.js';

describe('Events, RBAC Boundaries, Channels & Dashboard Cache API', () => {
  let orgToken;
  let leadStageToken;
  let volStageToken;
  let volTechToken;
  let outsiderToken;
  let eventId;

  beforeAll(async () => {
    await connectTestDb();
  }, 180000);

  beforeEach(async () => {
    await resetTestDb();

    const org = await registerUser({ name: 'Org One', email: 'org1@iiita.ac.in', globalRole: 'organizer' });
    const leadStage = await registerUser({ name: 'Lead Stage', email: 'lead.stage@iiita.ac.in', globalRole: 'team_lead' });
    const volStage = await registerUser({ name: 'Vol Stage', email: 'vol.stage@iiita.ac.in', globalRole: 'volunteer' });
    const volTech = await registerUser({ name: 'Vol Tech', email: 'vol.tech@iiita.ac.in', globalRole: 'volunteer' });
    const outsider = await registerUser({ name: 'Outsider', email: 'outsider@iiita.ac.in', globalRole: 'organizer' });

    orgToken = org.token;
    leadStageToken = leadStage.token;
    volStageToken = volStage.token;
    volTechToken = volTech.token;
    outsiderToken = outsider.token;

    const eventRes = await request(app)
      .post('/api/events')
      .set('Authorization', `Bearer ${orgToken}`)
      .send({
        title: 'Effervescence Fest',
        description: 'Annual cultural fest at IIITA',
        venue: 'Main Auditorium',
        startDate: '2099-10-10',
        endDate: '2099-10-12',
      });
    eventId = eventRes.body.id;

    await request(app)
      .post(`/api/events/${eventId}/members`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({ email: 'lead.stage@iiita.ac.in', role: 'team_lead', teamName: 'Stage Crew' });

    await request(app)
      .post(`/api/events/${eventId}/members`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({ email: 'vol.stage@iiita.ac.in', role: 'volunteer', teamName: 'Stage Crew' });

    await request(app)
      .post(`/api/events/${eventId}/members`)
      .set('Authorization', `Bearer ${orgToken}`)
      .send({ email: 'vol.tech@iiita.ac.in', role: 'volunteer', teamName: 'Tech Team' });
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  describe('Event creation & access boundaries', () => {
    test('blocks team_lead and volunteer from creating new events (403)', async () => {
      const leadAttempt = await request(app)
        .post('/api/events')
        .set('Authorization', `Bearer ${leadStageToken}`)
        .send({ title: 'Unauthorized Event' });
      expect(leadAttempt.status).toBe(403);

      const volAttempt = await request(app)
        .post('/api/events')
        .set('Authorization', `Bearer ${volStageToken}`)
        .send({ title: 'Unauthorized Event 2' });
      expect(volAttempt.status).toBe(403);
    });

    test('blocks non-member users from reading or mutating an event they do not belong to (403)', async () => {
      const readRes = await request(app)
        .get(`/api/events/${eventId}`)
        .set('Authorization', `Bearer ${outsiderToken}`);
      expect(readRes.status).toBe(403);

      const dashRes = await request(app)
        .get(`/api/events/${eventId}/dashboard`)
        .set('Authorization', `Bearer ${outsiderToken}`);
      expect(dashRes.status).toBe(403);

      const msgRes = await request(app)
        .get(`/api/events/${eventId}/messages`)
        .set('Authorization', `Bearer ${outsiderToken}`);
      expect(msgRes.status).toBe(403);
    });

    test('blocks team_lead and volunteer from updating or deleting event settings (403)', async () => {
      const patchByLead = await request(app)
        .patch(`/api/events/${eventId}`)
        .set('Authorization', `Bearer ${leadStageToken}`)
        .send({ venue: 'Hacked Venue' });
      expect(patchByLead.status).toBe(403);

      const deleteByVol = await request(app)
        .delete(`/api/events/${eventId}`)
        .set('Authorization', `Bearer ${volStageToken}`);
      expect(deleteByVol.status).toBe(403);
    });
  });

  describe('Member management RBAC boundaries', () => {
    test('allows team_lead to add a volunteer to their own team, but blocks adding team_leads or cross-team volunteers', async () => {
      await registerUser({ name: 'New Vol', email: 'newvol@iiita.ac.in', globalRole: 'volunteer' });

      const crossTeam = await request(app)
        .post(`/api/events/${eventId}/members`)
        .set('Authorization', `Bearer ${leadStageToken}`)
        .send({ email: 'newvol@iiita.ac.in', role: 'volunteer', teamName: 'Tech Team' });
      expect(crossTeam.status).toBe(403);

      const promoteLead = await request(app)
        .post(`/api/events/${eventId}/members`)
        .set('Authorization', `Bearer ${leadStageToken}`)
        .send({ email: 'newvol@iiita.ac.in', role: 'team_lead', teamName: 'Stage Crew' });
      expect(promoteLead.status).toBe(403);

      const ownTeamAdd = await request(app)
        .post(`/api/events/${eventId}/members`)
        .set('Authorization', `Bearer ${leadStageToken}`)
        .send({ email: 'newvol@iiita.ac.in', role: 'volunteer', teamName: 'Stage Crew' });
      expect(ownTeamAdd.status).toBe(201);
      expect(ownTeamAdd.body).toEqual({
        id: expect.any(String),
        name: 'New Vol',
        email: 'newvol@iiita.ac.in',
        role: 'volunteer',
        teamName: 'Stage Crew',
      });
    });

    test('blocks volunteers from adding members (403) and handles duplicate/unregistered errors (409/404)', async () => {
      await registerUser({ name: 'Spare Vol', email: 'spare@iiita.ac.in', globalRole: 'volunteer' });

      const volAdd = await request(app)
        .post(`/api/events/${eventId}/members`)
        .set('Authorization', `Bearer ${volStageToken}`)
        .send({ email: 'spare@iiita.ac.in', role: 'volunteer', teamName: 'Stage Crew' });
      expect(volAdd.status).toBe(403);

      const duplicate = await request(app)
        .post(`/api/events/${eventId}/members`)
        .set('Authorization', `Bearer ${orgToken}`)
        .send({ email: 'vol.stage@iiita.ac.in', role: 'volunteer', teamName: 'Stage Crew' });
      expect(duplicate.status).toBe(409);

      const missingUser = await request(app)
        .post(`/api/events/${eventId}/members`)
        .set('Authorization', `Bearer ${orgToken}`)
        .send({ email: 'nobody@iiita.ac.in', role: 'volunteer', teamName: 'Stage Crew' });
      expect(missingUser.status).toBe(404);
    });
  });

  describe('Messaging channel isolation', () => {
    test('enforces strict organizer-channel and per-team channel access control', async () => {
      // Volunteer cannot read or post to organizer channel
      const volReadOrg = await request(app)
        .get(`/api/events/${eventId}/messages`)
        .set('Authorization', `Bearer ${volStageToken}`);
      expect(volReadOrg.status).toBe(403);

      const volPostOrg = await request(app)
        .post(`/api/events/${eventId}/messages`)
        .set('Authorization', `Bearer ${volStageToken}`)
        .send({ teamName: null, text: 'Unauthorized broadcast' });
      expect(volPostOrg.status).toBe(403);

      // Volunteer cannot read or post to another team's channel
      const volCrossRead = await request(app)
        .get(`/api/events/${eventId}/messages?teamName=Tech%20Team`)
        .set('Authorization', `Bearer ${volStageToken}`);
      expect(volCrossRead.status).toBe(403);

      // Team Lead cannot access another team's channel, but CAN access org channel
      const leadCrossRead = await request(app)
        .get(`/api/events/${eventId}/messages?teamName=Tech%20Team`)
        .set('Authorization', `Bearer ${leadStageToken}`);
      expect(leadCrossRead.status).toBe(403);

      const leadPostOrg = await request(app)
        .post(`/api/events/${eventId}/messages`)
        .set('Authorization', `Bearer ${leadStageToken}`)
        .send({ teamName: null, text: 'Stage Crew ready!' });
      expect(leadPostOrg.status).toBe(201);

      // Volunteer can post & read inside own team channel
      const volPostOwn = await request(app)
        .post(`/api/events/${eventId}/messages`)
        .set('Authorization', `Bearer ${volStageToken}`)
        .send({ teamName: 'Stage Crew', text: 'Mic check done' });
      expect(volPostOwn.status).toBe(201);
      expect(volPostOwn.body.teamName).toBe('Stage Crew');

      const volReadOwn = await request(app)
        .get(`/api/events/${eventId}/messages?teamName=Stage%20Crew`)
        .set('Authorization', `Bearer ${volStageToken}`);
      expect(volReadOwn.status).toBe(200);
      expect(volReadOwn.body).toHaveLength(1);
      expect(volReadOwn.body[0].text).toBe('Mic check done');
    });
  });

  describe('SubEvents, Announcements & Dashboard response schema', () => {
    test('restricts schedule/announcement mutations to organizers and scopes volunteer dashboard feed', async () => {
      const stageSub = await request(app)
        .post(`/api/events/${eventId}/subevents`)
        .set('Authorization', `Bearer ${orgToken}`)
        .send({
          title: 'Opening Ceremony',
          date: '2099-10-10',
          startTime: '18:00',
          endTime: '19:30',
          assignedTeam: 'Stage Crew',
        });
      expect(stageSub.status).toBe(201);

      const techSub = await request(app)
        .post(`/api/events/${eventId}/subevents`)
        .set('Authorization', `Bearer ${orgToken}`)
        .send({
          title: 'Livestream Setup',
          date: '2099-10-10',
          startTime: '16:00',
          endTime: '17:30',
          assignedTeam: 'Tech Team',
        });
      expect(techSub.status).toBe(201);

      const nonOrgSub = await request(app)
        .post(`/api/events/${eventId}/subevents`)
        .set('Authorization', `Bearer ${leadStageToken}`)
        .send({ title: 'Rogue SubEvent' });
      expect(nonOrgSub.status).toBe(403);

      const annRes = await request(app)
        .post(`/api/events/${eventId}/announcements`)
        .set('Authorization', `Bearer ${orgToken}`)
        .send({ title: 'Gate Open', body: 'Report 30 mins early.' });
      expect(annRes.status).toBe(201);

      // Volunteer dashboard filters upcomingSubEvents to their assigned team
      const volDash = await request(app)
        .get(`/api/events/${eventId}/dashboard`)
        .set('Authorization', `Bearer ${volTechToken}`);
      expect(volDash.status).toBe(200);
      expect(volDash.body).toMatchObject({
        role: 'volunteer',
        teamName: 'Tech Team',
        stats: {
          totalMembers: 4,
          totalTeams: 2,
          totalSubEvents: 2,
          totalAnnouncements: 1,
        },
      });
      expect(volDash.body.upcomingSubEvents.map(s => s.title)).toEqual(['Livestream Setup']);
    });
  });
});
