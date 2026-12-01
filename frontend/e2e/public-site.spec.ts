import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { API_FIXTURE, loginApi } from './api-fixtures'

const course = `/courses/${API_FIXTURE.courseSlug}`
const preview = `${course}/preview`
const viewports = [
  { label: '1440x900', width: 1440, height: 900 },
  { label: '768x1024', width: 768, height: 1024 },
  { label: '390x844', width: 390, height: 844 },
  { label: '320x640', width: 320, height: 640 },
]

async function capture(page: Page, name: string) {
  await page.screenshot({
    path: test.info().outputPath(name),
    fullPage: true,
    animations: 'disabled',
  })
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)
}

async function expectAxePass(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).analyze()
  expect(
    result.violations,
    `${label}: ${result.violations.map((item) => item.id).join(', ')}`,
  ).toEqual([])
}

test.describe('public website responsive routes', () => {
  const routes = [
    {
      path: '/',
      heading: 'Học tiếng Đức cùng fixture E2E',
      title: 'PAniverseDeutsch E2E | PAniverseDeutsch',
    },
    { path: '/courses', heading: 'Chọn lộ trình phù hợp', title: 'Khóa học | PAniverseDeutsch' },
    {
      path: course,
      heading: 'Khóa học E2E tiếng Đức A1',
      title: 'Khóa học E2E tiếng Đức A1 | PAniverseDeutsch',
    },
    {
      path: preview,
      heading: 'Guten Tag · bài học E2E',
      title: 'Khóa học E2E tiếng Đức A1 · Học thử | PAniverseDeutsch',
    },
  ]

  for (const viewport of viewports) {
    test(`renders all API-backed product routes at ${viewport.label}`, async ({ page }) => {
      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(error.message))
      await page.setViewportSize(viewport)
      for (const route of routes) {
        await page.goto(route.path)
        await expect(
          page.getByRole('heading', { name: route.heading, exact: true }).first(),
        ).toBeVisible({ timeout: 15_000 })
        await expect(page).toHaveTitle(route.title, { timeout: 15_000 })
        await expect(
          page.getByText('Bản demo sản phẩm · Nội dung minh họa, chưa kết nối dữ liệu thật'),
        ).toHaveCount(0)
        if (route.path === '/') await expect(page.locator('#footer-contact')).toBeVisible()
        if (route.path === '/courses') {
          await expect(
            page.getByRole('link', { name: 'Khóa học E2E tiếng Đức A1', exact: true }),
          ).toBeVisible({ timeout: 15_000 })
        }
        await expectNoHorizontalOverflow(page)
        await capture(
          page,
          `${route.path === '/' ? 'home' : route.path === '/courses' ? 'catalog' : route.path.includes('/preview') ? 'preview' : 'course-detail'}-${viewport.label}.png`,
        )
      }
      expect(pageErrors).toEqual([])
    })
  }
})

test('supports chapter and lesson URL state, reload, Back and Forward', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(course)
  const firstChapter = page.getByRole('button', { name: 'Chào hỏi · dữ liệu kiểm thử' })
  await firstChapter.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('link', { name: 'Học thử miễn phí' }).first()).toBeVisible()
  await page.getByRole('link', { name: 'Học thử miễn phí' }).first().click()
  await expect(page).toHaveURL(preview)
  await expect(page.getByRole('heading', { name: 'Guten Tag · bài học E2E' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Guten Tag · bài học E2E' })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(course)
  await page.goForward()
  await expect(page.getByRole('heading', { name: 'Guten Tag · bài học E2E' })).toBeVisible()
})

test('keeps paid preview sections guarded and routes purchase CTA through API login', async ({
  page,
}) => {
  await page.goto(`${preview}?sectionId=${API_FIXTURE.paidSectionId}`)
  await expect(
    page.getByText('chương đang chọn chưa được cấu hình để học thử', { exact: false }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /Xem chương trình và đăng ký/ })).toBeVisible()

  await page.goto(course)
  await page.getByRole('button', { name: 'Đăng ký khóa học' }).click()
  await expect(page).toHaveURL(/\/login\?returnTo=.*checkout/)
  await loginApi(page, API_FIXTURE.activeStudentEmail, `/checkout/${API_FIXTURE.courseId}`)
  await expect(page).toHaveURL(`/checkout/${API_FIXTURE.courseId}`)
})

test('restores the landing scroll position after browser Back and supports keyboard routes', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('#footer-contact')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollHeight))
    .toBeGreaterThan(3000)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight - innerHeight))
  const savedScroll = await page.evaluate(() => window.scrollY)
  const catalogLink = page
    .getByRole('navigation', { name: 'Khám phá' })
    .getByRole('link', { name: 'Khóa học', exact: true })
  await catalogLink.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/courses')
  await expect(page.getByRole('heading', { name: 'Chọn lộ trình phù hợp' })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL('/')
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(savedScroll - 24)
})

test('handles invalid slugs and invalid preview sections with recoverable errors', async ({
  page,
}) => {
  await page.goto('/courses/unknown-course')
  await expect(
    page.getByRole('status').filter({ hasText: 'Không tìm thấy khóa học' }),
  ).toBeVisible()
  await page.goto(`${preview}?sectionId=not-a-section`)
  await expect(page.getByText('chương đang chọn chưa được cấu hình để học thử')).toBeVisible()
  await expect(page).toHaveURL(/sectionId=not-a-section/)
})

test('mobile chapter selector, public menu, keyboard access and key states pass axe', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(preview)
  await expect(page.getByRole('heading', { name: 'Guten Tag · bài học E2E' })).toBeVisible()
  await page.getByRole('button', { name: 'Nội dung chương 1' }).click()
  const outline = page.getByRole('dialog', { name: 'Nội dung chương 1' })
  await expect(outline).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await expectAxePass(page, 'mobile preview')
  await outline.getByRole('button', { name: 'Đóng menu' }).click()
  await expect(outline).toHaveCount(0)
  await page.getByRole('button', { name: 'Mở điều hướng học viên' }).click()
  const menu = page.getByRole('dialog', { name: 'Khu vực học viên' })
  await expect(menu).toBeVisible()
  await expectAxePass(page, 'mobile student navigation')
  await menu.getByRole('link', { name: 'Khóa học của tôi', exact: true }).click()
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fstudent%2Fcourses/)
  await expect(page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible()

  await page.setViewportSize({ width: 1440, height: 900 })
  for (const [route, name] of [
    ['/', 'landing'],
    ['/courses', 'catalog'],
    [course, 'course detail'],
    [preview, 'preview'],
  ] as const) {
    await page.goto(route)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expectAxePass(page, name)
  }
})

test('captures a visible catalog loading state', async ({ page }) => {
  await page.addInitScript(() => {
    const originalSetTimeout = window.setTimeout.bind(window)
    window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
      originalSetTimeout(
        handler,
        Math.max(timeout ?? 0, 1500),
        ...args,
      )) as typeof window.setTimeout
  })
  await page.goto('/courses')
  await expect(page.getByRole('status').filter({ hasText: 'Đang tải khóa học' })).toBeVisible()
  await capture(page, 'catalog-loading.png')
})
