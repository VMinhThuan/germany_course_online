import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { API_FIXTURE, loginApi, resetApiFixtures } from './api-fixtures'

test.beforeEach(async ({ request }) => {
  await resetApiFixtures(request)
})

async function submitQuiz(page: Page) {
  await page.getByRole('button', { name: 'Bắt đầu làm bài' }).click()
  await page.getByRole('radio').first().check()
  await page.getByRole('button', { name: 'Nộp bài' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Nộp bài' }).click()
  await expect(page).toHaveURL(/\/learn\/quizzes\/[^/]+\/result/)
}

test('learning course, lesson notes, exercise completion and quiz result use the API fixture', async ({
  page,
}) => {
  await loginApi(page, API_FIXTURE.activeStudentEmail)
  await page.goto(`/learn/courses/${API_FIXTURE.courseId}`)
  await expect(page.getByRole('heading', { name: 'Lộ trình khóa học' })).toBeVisible()
  await page.getByRole('button', { name: 'Mở chương' }).first().click()
  const openLesson = page.getByRole('button', { name: 'Guten Tag · bài học E2E', exact: true })
  await expect(openLesson).toBeVisible()
  await openLesson.click()
  await expect(page).toHaveURL(`/learn/lessons/${API_FIXTURE.lessonId}`)
  await expect(page.getByRole('heading', { name: 'Guten Tag · bài học E2E' })).toBeVisible()
  await page.getByLabel('Nội dung ghi chú').fill('Ghi chú từ API-backed E2E.')
  await page.getByRole('button', { name: 'Lưu ghi chú' }).click()
  await expect(page.getByText('Đã lưu', { exact: true })).toBeVisible()

  await page.goto(`/learn/exercises/${API_FIXTURE.fileExerciseId}`)
  await expect(page.getByRole('heading', { name: 'Lời giải của bài tập này' })).toBeVisible()
  await page.getByRole('button', { name: 'Đánh dấu hoàn thành' }).click()
  await expect(page.getByText('Bài tập đã hoàn thành')).toBeVisible()

  await page.goto(`/learn/exercises/${API_FIXTURE.quizExerciseId}`)
  await submitQuiz(page)
  await expect(page.getByText(/câu đúng/)).toBeVisible()
  await page.goto('/student/progress')
  await expect(page.getByRole('heading', { name: 'Tiến độ học tập' })).toBeVisible()
})

test('mobile learner navigation reaches courses, lesson and progress', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await loginApi(page, API_FIXTURE.activeStudentEmail)
  await page.getByRole('button', { name: 'Mở điều hướng học viên' }).click()
  const navigation = page.getByRole('dialog', { name: 'Khu vực học viên' })
  await navigation.getByRole('link', { name: 'Khóa học của tôi' }).click()
  await expect(page).toHaveURL('/student/courses')
  await page.getByRole('link', { name: /Tiếp tục học|Xem lộ trình/ }).click()
  await expect(page).toHaveURL(`/learn/lessons/${API_FIXTURE.lessonId}`)
  await page.getByRole('button', { name: 'Mở điều hướng học viên' }).click()
  await page
    .getByRole('dialog', { name: 'Khu vực học viên' })
    .getByRole('link', { name: 'Khóa học của tôi' })
    .click()
  await page.goto('/student/progress')
  await expect(page.getByRole('heading', { name: 'Tiến độ học tập' })).toBeVisible()
})

test('invalid learning and order deep links show recoverable API errors', async ({ page }) => {
  await loginApi(page, API_FIXTURE.activeStudentEmail)
  await page.goto(`/learn/courses/${API_FIXTURE.courseId}/sections/not-a-section`)
  await expect(page.getByRole('alert').filter({ hasText: 'Chưa tải được dữ liệu' })).toBeVisible()
  await page.goto('/student/orders/not-an-order')
  await expect(page.getByRole('alert').filter({ hasText: 'Chưa tải được dữ liệu' })).toBeVisible()
  await page.goto(`/learn/lessons/${API_FIXTURE.lessonId}`)
  await expect(page.getByRole('heading', { name: 'Guten Tag · bài học E2E' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Guten Tag · bài học E2E' })).toBeVisible()
})

test('checkout quote, coupon and pending transfer order use server state', async ({ page }) => {
  await loginApi(page, API_FIXTURE.studentEmail)
  await page.goto(`/checkout/${API_FIXTURE.courseId}`)
  await expect(page.getByRole('heading', { name: 'Mua khóa học' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Khóa học E2E tiếng Đức A1' })).toBeVisible()
  await page.getByLabel('Mã ưu đãi').fill('BE04E2E10')
  await page.getByRole('button', { name: 'Áp dụng' }).click()
  await expect(page.getByText('Coupon can be applied.')).toBeVisible()
  await page.getByRole('button', { name: 'Tiếp tục thanh toán' }).click()
  await expect(page).toHaveURL(/\/orders\/[^/]+\/pending$/)
  await expect(page.getByText('Chờ bạn hoàn tất thanh toán')).toBeVisible()
  await expect(page.getByText('BANK E2E · TEST ONLY')).toBeVisible()
})

test('profile and session pages remain available for an enrolled student', async ({ page }) => {
  await loginApi(page, API_FIXTURE.activeStudentEmail)
  await page.goto('/student/profile')
  await expect(page.getByRole('heading', { name: 'Tài khoản học viên' })).toBeVisible()
  await page.goto('/student/security/sessions')
  await expect(page.getByRole('heading', { name: 'Phiên đăng nhập' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Phiên hiện tại' })).toBeVisible()
  await page.goto('/help')
  await expect(page.getByRole('heading', { name: 'Trợ giúp và câu hỏi thường gặp' })).toBeVisible()
})

test('student product routes have no horizontal overflow at supported widths', async ({ page }) => {
  await loginApi(page, API_FIXTURE.activeStudentEmail)
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(viewport)
    await page.goto(`/learn/lessons/${API_FIXTURE.lessonId}`)
    await expect(page.getByRole('main')).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1)
  }
})

test('public and authenticated student pages pass critical accessibility checks', async ({
  page,
}) => {
  for (const route of ['/', '/courses', '/help']) {
    await page.goto(route)
    const result = await new AxeBuilder({ page }).analyze()
    expect(
      result.violations.filter((item) => item.impact === 'critical' || item.impact === 'serious'),
      route,
    ).toEqual([])
  }
  await loginApi(page, API_FIXTURE.activeStudentEmail)
  await page.goto('/student')
  await expect(page.getByRole('heading', { name: 'Tổng quan học tập' })).toBeVisible()
  const result = await new AxeBuilder({ page }).analyze()
  expect(
    result.violations.filter((item) => item.impact === 'critical' || item.impact === 'serious'),
  ).toEqual([])
})

test('admin fixture can access the admin dashboard without student-only restrictions', async ({
  page,
}) => {
  await loginApi(page, API_FIXTURE.adminEmail, '/admin')
  await expect(page).toHaveURL('/admin')
  await expect(page.getByRole('heading', { name: 'Tổng quan' })).toBeVisible()
})
