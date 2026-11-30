import { test, expect } from '@playwright/test';

const uniqueSuffix = () => `${Date.now()}_${Math.floor(Math.random() * 10000)}`;

test.describe('RBAC Boundaries & Real-Time Socket.IO Chat E2E', () => {
  test('enforces role-gated UI workflows and delivers real-time team messages across browser contexts', async ({
    browser,
    request,
  }) => {
    const id = uniqueSuffix();
    const password = 'Password123!';
    const teamName = 'Stage Crew';

    const orgEmail = `org_${id}@iiita.ac.in`;
    const leadEmail = `lead_${id}@iiita.ac.in`;
    const volEmail = `vol_${id}@iiita.ac.in`;
    const extraVolEmail = `vol2_${id}@iiita.ac.in`;

    // Seed users and event cleanly via API before exercising multi-user browser UI
    const orgReg = await request.post('/api/auth/register', {
      data: { name: 'Organizer Seed', email: orgEmail, password, globalRole: 'organizer' },
    });
    expect(orgReg.status()).toBe(201);
    const { token: orgToken } = await orgReg.json();

    await request.post('/api/auth/register', {
      data: { name: 'Stage Lead', email: leadEmail, password, globalRole: 'team_lead' },
    });
    await request.post('/api/auth/register', {
      data: { name: 'Stage Volunteer', email: volEmail, password, globalRole: 'volunteer' },
    });
    await request.post('/api/auth/register', {
      data: { name: 'Extra Volunteer', email: extraVolEmail, password, globalRole: 'volunteer' },
    });

    const eventRes = await request.post('/api/events', {
      headers: { Authorization: `Bearer ${orgToken}` },
      data: {
        title: `Live Sync Event ${id}`,
        venue: 'Main Stage',
        startDate: '2099-11-15',
        endDate: '2099-11-16',
      },
    });
    expect(eventRes.status()).toBe(201);
    const event = await eventRes.json();

    await request.post(`/api/events/${event.id}/members`, {
      headers: { Authorization: `Bearer ${orgToken}` },
      data: { email: leadEmail, role: 'team_lead', teamName },
    });
    await request.post(`/api/events/${event.id}/members`, {
      headers: { Authorization: `Bearer ${orgToken}` },
      data: { email: volEmail, role: 'volunteer', teamName },
    });

    // Spin up two isolated browser contexts: Team Lead + Volunteer
    const leadContext = await browser.newContext();
    const volContext = await browser.newContext();
    const leadPage = await leadContext.newPage();
    const volPage = await volContext.newPage();

    try {
      // 1. Team Lead logs in via UI
      await leadPage.goto('/login');
      await leadPage.getByText("I'm a Team Lead").click();
      await leadPage.locator('input[placeholder="yourname@iiita.ac.in"]').fill(leadEmail);
      await leadPage.locator('input[type="password"]').fill(password);
      await leadPage.getByRole('button', { name: 'Sign In' }).click();
      await expect(leadPage).toHaveURL(new RegExp(`/event/${event.id}/dashboard$`));

      // Verify Organizer-only links are absent for Team Lead
      await expect(leadPage.locator('.sidebar-nav')).not.toContainText('Settings');
      await expect(leadPage.locator('.sidebar-nav')).not.toContainText('Announcements');

      // Team Lead adds a volunteer to their own team via UI
      await leadPage.locator('.sidebar-nav').getByText('My Team').click();
      await leadPage.locator('input[placeholder="volunteer@iiita.ac.in"]').fill(extraVolEmail);
      await leadPage.getByRole('button', { name: '+ Add Volunteer' }).click();
      await expect(leadPage.getByText(`Extra Volunteer added to ${teamName}`)).toBeVisible();

      // 2. Volunteer logs in via UI in second browser context
      await volPage.goto('/login');
      await volPage.getByText("I'm a Volunteer").click();
      await volPage.locator('input[placeholder="yourname@iiita.ac.in"]').fill(volEmail);
      await volPage.locator('input[type="password"]').fill(password);
      await volPage.getByRole('button', { name: 'Sign In' }).click();
      await expect(volPage).toHaveURL(new RegExp(`/event/${event.id}/dashboard$`));

      // Verify privileged links are absent for Volunteer
      await expect(volPage.locator('.sidebar-nav')).not.toContainText('Teams');
      await expect(volPage.locator('.sidebar-nav')).not.toContainText('My Team');
      await expect(volPage.locator('.sidebar-nav')).not.toContainText('Settings');

      // 3. Real-time Socket.IO messaging without page reload
      await leadPage.locator('.sidebar-nav').getByText('Messages').click();
      await leadPage.getByRole('button', { name: `My Team (${teamName})` }).click();

      await volPage.locator('.sidebar-nav').getByText('Team Channel').click();
      await expect(volPage.locator('.messages-feed')).toBeVisible();

      const leadMsg = `Sound check starts now (${id})`;
      await leadPage.locator('.message-input textarea').fill(leadMsg);
      await leadPage.locator('.message-input button').click();

      // Volunteer receives message live without reloading
      await expect(leadPage.locator('.messages-feed')).toContainText(leadMsg);
      await expect(volPage.locator('.messages-feed')).toContainText(leadMsg);

      const volReply = `Stage mic ready (${id})`;
      await volPage.locator('.message-input textarea').fill(volReply);
      await volPage.locator('.message-input button').click();

      // Team Lead receives volunteer reply live without reloading
      await expect(volPage.locator('.messages-feed')).toContainText(volReply);
      await expect(leadPage.locator('.messages-feed')).toContainText(volReply);
    } finally {
      await leadContext.close();
      await volContext.close();
    }
  });
});
