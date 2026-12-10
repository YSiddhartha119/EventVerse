import { test, expect } from '@playwright/test';

const uniqueSuffix = () => `${Date.now()}_${Math.floor(Math.random() * 10000)}`;

test.describe('Authentication & Organizer Onboarding E2E', () => {
  test('redirects unauthenticated visitors from /home to /login', async ({ page }) => {
    await page.goto('/home');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'EventVerse' })).toBeVisible();
  });

  test('blocks non-@iiita.ac.in email registration in the UI', async ({ page }) => {
    await page.goto('/login');
    await page.getByText("I'm an Organizer").click();
    await page.getByRole('button', { name: 'Sign Up' }).click();

    await page.locator('.form-group:has(label:text-is("Full Name")) input').fill('External User');
    await page.locator('input[placeholder="yourname@iiita.ac.in"]').fill('external@gmail.com');
    await page.locator('input[type="password"]').fill('Password123!');
    await page.getByRole('button', { name: 'Create Account' }).click();

    await expect(page.locator('.error-msg')).toContainText('@iiita.ac.in');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('registers an @iiita.ac.in organizer and creates a new event end-to-end', async ({ page }) => {
    const id = uniqueSuffix();
    const email = `e2e_org_${id}@iiita.ac.in`;
    const eventTitle = `Aparoksha Tech Fest ${id}`;

    await page.goto('/login');
    await page.getByText("I'm an Organizer").click();
    await page.getByRole('button', { name: 'Sign Up' }).click();

    await page.locator('.form-group:has(label:text-is("Full Name")) input').fill('E2E Organizer');
    await page.locator('input[placeholder="yourname@iiita.ac.in"]').fill(email);
    await page.locator('input[type="password"]').fill('Password123!');
    await page.getByRole('button', { name: 'Create Account' }).click();

    await expect(page).toHaveURL(/\/home$/);
    await page.getByRole('button', { name: 'Create New Event' }).click();

    await expect(page).toHaveURL(/\/events\/new$/);
    await page.locator('.form-group:has(label:text-is("Event Title")) input').fill(eventTitle);
    await page.locator('.form-group:has(label:text-is("Description")) textarea').fill('Playwright E2E test event');
    await page.locator('.form-group:has(label:text-is("Venue / Location")) input').fill('IIITA Auditorium');
    await page.getByRole('button', { name: 'Create Event' }).click();

    await expect(page).toHaveURL(/\/event\/[a-f0-9]+\/dashboard$/);
    await expect(page.locator('.banner-content h1')).toHaveText(eventTitle);
    await expect(page.locator('.stats-grid')).toContainText('Total Members');
  });

  test('blocks signing in as Volunteer with Organizer credentials', async ({ page, request }) => {
    const id = uniqueSuffix();
    const email = `e2e_role_lock_${id}@iiita.ac.in`;

    const regRes = await request.post('/api/auth/register', {
      data: {
        name: 'Role Locked Organizer',
        email,
        password: 'Password123!',
        globalRole: 'organizer',
      },
    });
    expect(regRes.status()).toBe(201);

    await page.goto('/login');
    await page.getByText("I'm a Volunteer").click();

    await page.locator('input[placeholder="yourname@iiita.ac.in"]').fill(email);
    await page.locator('input[type="password"]').fill('Password123!');
    await page.getByRole('button', { name: 'Sign In' }).click();

    await expect(page.locator('.error-msg')).toContainText(/registered as.*Organizer/i);
    await expect(page).toHaveURL(/\/login$/);
  });
});
