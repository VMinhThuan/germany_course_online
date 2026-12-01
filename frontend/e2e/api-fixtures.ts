import { expect, type APIRequestContext, type Page } from '@playwright/test'

export const API_FIXTURE = {
  studentEmail: 'student.be04@example.test',
  activeStudentEmail: 'student-b.be05@example.test',
  adminEmail: 'admin.be04@example.test',
  password: 'BE04-Isolated-Test-123!',
  courseSlug: 'be04-e2e-a1',
  courseId: '660000000000000000000003',
  sectionId: '660000000000000000000004',
  paidSectionId: '66000000000000000000000f',
  lessonId: '660000000000000000000005',
  paidLessonId: '660000000000000000000010',
  fileExerciseId: '660000000000000000000006',
  quizExerciseId: '660000000000000000000007',
} as const

export const E2E_WEB_ORIGIN = 'http://127.0.0.1:4173'
const controlToken = 'BE05-LOCAL-RESET-ONLY-6f3bf983'

export async function resetApiFixtures(request: APIRequestContext) {
  const response = await request.post('http://127.0.0.1:4142/reset', {
    headers: { Origin: E2E_WEB_ORIGIN, 'X-BE05-Control': controlToken },
  })
  expect(response.status()).toBe(204)
}

export async function loginApi(
  page: Page,
  email = API_FIXTURE.studentEmail,
  returnTo = '/student',
) {
  await page.goto(`/login?returnTo=${encodeURIComponent(returnTo)}`)
  const response = page.waitForResponse(
    (item) =>
      item.request().method() === 'POST' && new URL(item.url()).pathname === '/api/v1/auth/login',
  )
  await page.getByLabel('Email').fill(email)
  await page.locator('#login-password').fill(API_FIXTURE.password)
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
  await expect(page).not.toHaveURL(/\/login/)
  return (await (await response).json()).data.accessToken as string
}
