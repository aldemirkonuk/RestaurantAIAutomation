import { test, expect } from '@playwright/test'
import { mockAuthState, themeChosen } from './auth.setup'

test.describe('Navigation Guards', () => {
  test('all protected routes redirect unauthenticated users to /login', async ({ page }) => {
    test.setTimeout(60000)
    // `/` is not here: a stranger there gets the landing page (ADR 0320/0344).
    const protectedRoutes = ['/inventory', '/orders', '/wines', '/reports', '/settings']

    for (const route of protectedRoutes) {
      await page.goto(route)
      await page.waitForURL('**/login', { timeout: 10000 })
      expect(page.url()).toContain('/login')
    }
  })

  test('public routes accessible without auth', async ({ page }) => {
    // /login — should render without redirect (endpaper door, ADR 0149 row 35)
    await page.goto('/login')
    await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible()
    expect(page.url()).toContain('/login')

    // /register — should render without redirect
    await page.goto('/register')
    await expect(page).toHaveURL(/\/register/, { timeout: 10000 })

    // / — a stranger gets the landing page, not /login (ADR 0320/0344)
    await page.goto('/')
    await expect(page.locator('.mdv-landing')).toBeVisible({ timeout: 10000 })
    expect(new URL(page.url()).pathname).toBe('/')
  })

  test('an unknown address says so to a signed-out visitor, and does not ask them to sign in', async ({ page }) => {
    await page.goto('/this-route-does-not-exist?x=1')
    await expect(page.getByRole('heading', { name: 'This page is not here' })).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('/this-route-does-not-exist?x=1')).toBeVisible()
    expect(new URL(page.url()).pathname).toBe('/this-route-does-not-exist')
    await expect(page.getByRole('link', { name: 'Go to the front page' })).toHaveAttribute('href', '/')
    // Not only the bare address: one below a known page is unknown too.
    await page.goto('/wines/no-such/place')
    await expect(page.getByRole('heading', { name: 'This page is not here' })).toBeVisible({ timeout: 10000 })
  })

  test('an unknown address answers a signed-in person inside the house', async ({ page }) => {
    await mockAuthState(page)
    await themeChosen(page)
    await page.goto('/this-route-does-not-exist')
    await expect(page.getByText(/That page isn.t in the book/)).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('heading', { name: 'This page is not here' })).toHaveCount(0)
  })

  test('studio nav tabs are present when authenticated as developer', async ({ page }) => {
    await mockAuthState(page, ['developer'])
    await page.goto('/studio')

    // StudioLayout renders a header with nav links for developer role
    await expect(page.getByText('Mudavym Studio')).toBeVisible({ timeout: 10000 })

    // Developer role gets Queue and Certify nav links in StudioLayout
    await expect(page.getByRole('link', { name: 'Queue' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Certify' })).toBeVisible()
  })

  test('register page exposes account form fields', async ({ page }) => {
    // A bare /register is the landing page (ADR 0344); the landing's "Start
    // free" opens the create flow at `?type=new`, straight to step 1.
    await page.goto('/register?type=new')
    // Create flow step 1 ("Your Account") inputs are reachable through their
    // associated labels (htmlFor/id) — this test guards that association.
    await expect(page.getByLabel('Full Name')).toBeVisible({ timeout: 10000 })
    await expect(page.getByLabel('Email')).toBeVisible()
    // Anchored regex: a bare 'Password' substring would also match "Confirm Password *"
    await expect(page.getByLabel(/^Password \*$/)).toBeVisible()
    await expect(page.getByLabel('Confirm Password')).toBeVisible()
  })
})
