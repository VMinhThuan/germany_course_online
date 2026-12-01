import AxeBuilder from '@axe-core/playwright'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const studentEmail = 'student.be04@example.test'
const activeStudentEmail = 'student-b.be05@example.test'
const adminEmail = 'admin.be04@example.test'
const password = 'BE04-Isolated-Test-123!'
const webOrigin = 'http://127.0.0.1:4173'
const controlToken = 'BE05-LOCAL-RESET-ONLY-6f3bf983'

async function resetFixtures(request: APIRequestContext) {
  const response = await request.post('http://127.0.0.1:4142/reset', {
    headers: { Origin: webOrigin, 'X-BE05-Control': controlToken },
  })
  expect(response.status()).toBe(204)
}

test.beforeEach(async ({ request }) => {
  await resetFixtures(request)
})

async function login(page: Page, email: string) {
  if (!page.url().includes('/login')) await page.goto('/login')
  const loginResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/v1/auth/login',
  )
  await page.getByLabel('Email').fill(email)
  await page.locator('#login-password').fill(password)
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
  await expect(page).not.toHaveURL(/\/login/)
  return (await (await loginResponse).json()).data.accessToken as string
}

async function expectNoHorizontalOverflow(page: Page) {
  const excess = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  expect(excess).toBeLessThanOrEqual(1)
}

async function expectAxePass(page: Page, name: string) {
  const result = await new AxeBuilder({ page }).analyze()
  expect(
    result.violations,
    `${name}: ${result.violations.map((item) => `${item.id} (${item.nodes.length})`).join(', ')}`,
  ).toEqual([])
}

test('Flow A: public landing → API login → student dashboard', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('banner').getByRole('link', { name: 'Đăng nhập' })).toBeVisible()
  await page.getByRole('banner').getByRole('link', { name: 'Đăng nhập' }).click()
  await login(page, studentEmail)
  await expect(page).toHaveURL(/\/student$/)
  await expect(page.getByRole('heading', { name: 'Tổng quan học tập' })).toBeVisible()
  await expect(page.getByText('Chưa có khóa học')).toBeVisible()
  expect(errors).toEqual([])
})

test('Flow B: register a synthetic account without auto-authentication', async ({ page }) => {
  await page.goto('/register')
  await page.getByLabel('Họ và tên').fill('Học viên đăng ký BE-04')
  await page.getByLabel('Email').fill(`registration-${Date.now()}@example.test`)
  await page.locator('#register-password').fill(password)
  await page.getByLabel('Nhập lại mật khẩu').fill(password)
  await page.getByRole('button', { name: 'Tạo tài khoản' }).click()
  await expect(page.getByRole('status').getByText('Tài khoản đã được tạo')).toBeVisible()
  await expect(page).toHaveURL(/\/register$/)
  await expect(page.getByRole('region', { name: 'Điều khiển học viên' })).toHaveCount(0)
})

test('Flow C: forgot password returns an accepted, non-enumerating response', async ({ page }) => {
  await page.goto('/forgot-password')
  await page.getByLabel('Email').fill('unknown-account@example.test')
  const response = page.waitForResponse(
    (item) =>
      item.request().method() === 'POST' &&
      new URL(item.url()).pathname === '/api/v1/auth/password/forgot',
  )
  await page.getByRole('button', { name: 'Gửi hướng dẫn' }).click()
  expect((await response).ok()).toBe(true)
  await expect(page.getByText('Đã tiếp nhận yêu cầu')).toBeVisible()
  await expect(page.getByText(/không tiết lộ tài khoản có tồn tại/i)).toBeVisible()
})

test('Flow D: protected deep link returns to the requested page after API login', async ({
  page,
}) => {
  await page.goto('/student/courses')
  await expect(page).toHaveURL(/\/login\?returnTo=/)
  await login(page, activeStudentEmail)
  await expect(page).toHaveURL(/\/student\/courses$/)
  await expect(page.getByRole('heading', { name: 'Khóa học của tôi' })).toBeVisible()
})

test('Flow E: an authenticated student can discover the public course and free preview', async ({
  page,
}) => {
  await login(page, studentEmail)
  await expect(page.getByText('Chưa có khóa học')).toBeVisible()
  await page.getByRole('link', { name: 'Khám phá khóa học' }).click()
  await expect(page).toHaveURL('/courses')
  await expect(page.getByRole('heading', { name: /E2E tiếng Đức/i }).first()).toBeVisible()
})

test('Flow F: an enrolled synthetic student sees the course progress entry point', async ({
  page,
}) => {
  await login(page, activeStudentEmail)
  await page.goto('/student/courses')
  await expect(page.getByRole('heading', { name: 'Khóa học của tôi' })).toBeVisible()
  await expect(page.getByText(/Khóa học E2E tiếng Đức A1/)).toBeVisible()
  await expect(page.getByRole('link', { name: /Tiếp tục học|Xem lộ trình/ })).toBeVisible()
})

test('Flow G: the API session is role-aware and Admin is not rendered as a student', async ({
  page,
}) => {
  await login(page, adminEmail)
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByRole('heading', { name: 'Tổng quan' })).toBeVisible()
  await page.goto('/student')
  await expect(page).toHaveURL(/\/admin$/)
})

test('Flow H: logout clears the API session and protects routes again', async ({ page }) => {
  await login(page, studentEmail)
  await page.getByRole('button', { name: 'Tài khoản' }).click()
  await page.getByRole('menuitem', { name: 'Đăng xuất' }).click()
  await expect(page).toHaveURL(/\/login\?returnTo=/)
  await page.goto('/student/courses')
  await expect(page).toHaveURL(/\/login\?returnTo=/)
  await expect(page.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()
})

test('Flow I: a later Student login revokes the prior session and protects the old browser', async ({
  page,
  browser,
}) => {
  const previousAccessToken = await login(page, studentEmail)
  const replacementPage = await browser.newPage()
  await login(replacementPage, studentEmail)
  const response = await page.request.get('http://127.0.0.1:4141/api/v1/me/courses', {
    headers: { Authorization: `Bearer ${previousAccessToken}` },
  })
  expect(response.status()).toBe(401)
  expect((await response.json()).error.code).toBe('SESSION_REVOKED')
  await page.goto('/student/courses')
  await expect(page).toHaveURL(/\/login\?returnTo=/)
  await expect(page.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()
  await replacementPage.close()
})

test('auth and protected routes remain responsive at desktop, tablet, and mobile widths', async ({
  page,
}) => {
  const viewports = [
    { width: 1440, height: 900 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]
  for (const viewport of viewports) {
    await page.setViewportSize(viewport)
    await page.goto('/login')
    await expect(page.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.goto('/register')
    await expect(page.getByRole('heading', { name: 'Tạo tài khoản học viên' })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  }
})

test('keyboard auth validation and focus stay available', async ({ page }) => {
  await page.goto('/login')
  const email = page.getByLabel('Email')
  const passwordField = page.locator('#login-password')
  await email.focus()
  await page.keyboard.press('Tab')
  await expect(passwordField).toBeFocused()
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
  await expect(page.getByText('Nhập địa chỉ email hợp lệ.')).toBeVisible()
  await expect(page.getByText('Nhập mật khẩu.')).toBeVisible()
})

test('axe checks cover landing, auth, and protected entry states', async ({ page }) => {
  await page.goto('/')
  await expectAxePass(page, 'landing')
  await page.goto('/login')
  await expectAxePass(page, 'login')
  await page.goto('/register')
  await expectAxePass(page, 'registration')
  await login(page, studentEmail)
  await expect(page.getByRole('heading', { name: 'Tổng quan học tập' })).toBeVisible()
  await expectAxePass(page, 'student dashboard')
})
