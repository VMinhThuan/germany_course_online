import { lazy, Suspense } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { DecorativeHeading } from '@/domains/shared/decorative-heading'
import {
  ApiForgotPasswordPage,
  ApiLoginPage,
  ApiRegisterPage,
  ApiResetPasswordPage,
} from './api-pages'
import { useAuthSession } from './auth-session'
import { sanitizeReturnTo } from './redirects'
import { AuthChecking } from './shared'

const StudentDashboardPage = lazy(async () => {
  const pages = await import('@/app/student/pages')
  return { default: pages.StudentDashboardPage }
})
const StudentCoursesPage = lazy(async () => {
  const pages = await import('@/app/student/pages')
  return { default: pages.StudentCoursesPage }
})
const StudentProgressPage = lazy(async () => {
  const pages = await import('@/app/student-lms/learning-pages')
  return { default: pages.StudentProgressPage }
})
const LearningCoursePage = lazy(async () => {
  const pages = await import('@/app/student-lms/learning-pages')
  return { default: pages.LearningCoursePage }
})
const LearningSectionPage = lazy(async () => {
  const pages = await import('@/app/student-lms/learning-pages')
  return { default: pages.LearningSectionPage }
})
const LearningLessonPage = lazy(async () => {
  const pages = await import('@/app/student-lms/learning-pages')
  return { default: pages.LearningLessonPage }
})
const LearningExercisePage = lazy(async () => {
  const pages = await import('@/app/student-lms/learning-pages')
  return { default: pages.LearningExercisePage }
})
const LearningQuizPage = lazy(async () => {
  const pages = await import('@/app/student-lms/learning-pages')
  return { default: pages.LearningQuizPage }
})
const LearningQuizResultPage = lazy(async () => {
  const pages = await import('@/app/student-lms/learning-pages')
  return { default: pages.LearningQuizResultPage }
})
const CheckoutPage = lazy(async () => {
  const pages = await import('@/app/student-lms/commerce-pages')
  return { default: pages.CheckoutPage }
})
const CourseRenewalPage = lazy(async () => {
  const pages = await import('@/app/student-lms/commerce-pages')
  return { default: pages.CourseRenewalPage }
})
const OrderPendingPage = lazy(async () => {
  const pages = await import('@/app/student-lms/commerce-pages')
  return { default: pages.OrderPendingPage }
})
const OrderResultPage = lazy(async () => {
  const pages = await import('@/app/student-lms/commerce-pages')
  return { default: pages.OrderResultPage }
})
const StudentOrderDetailPage = lazy(async () => {
  const pages = await import('@/app/student-lms/commerce-pages')
  return { default: pages.StudentOrderDetailPage }
})
const StudentOrdersPage = lazy(async () => {
  const pages = await import('@/app/student-lms/commerce-pages')
  return { default: pages.StudentOrdersPage }
})
const StudentPasswordPage = lazy(async () => {
  const pages = await import('@/app/student-lms/account-pages')
  return { default: pages.StudentPasswordPage }
})
const StudentProfilePage = lazy(async () => {
  const pages = await import('@/app/student-lms/account-pages')
  return { default: pages.StudentProfilePage }
})
const StudentSessionsPage = lazy(async () => {
  const pages = await import('@/app/student-lms/account-pages')
  return { default: pages.StudentSessionsPage }
})

const AdminDashboardPage = lazy(async () => {
  const pages = await import('@/app/admin/pages')
  return { default: pages.AdminDashboardPage }
})
const AdminWorkspacePage = lazy(async () => {
  const pages = await import('@/app/admin/pages')
  return { default: pages.AdminWorkspacePage }
})

function AdminRouteLoading() {
  return (
    <main className="mx-auto grid min-h-[50vh] max-w-xl place-items-center px-5 py-12">
      <p role="status" className="text-sm text-ink-secondary">
        Đang tải khu vực quản trị…
      </p>
    </main>
  )
}

function StudentRouteLoading() {
  return (
    <main className="mx-auto grid min-h-[50vh] max-w-xl place-items-center px-5 py-12">
      <p role="status" className="text-sm text-ink-secondary">
        Đang tải không gian học tập…
      </p>
    </main>
  )
}

function StudentRouteBoundary() {
  return (
    <Suspense fallback={<StudentRouteLoading />}>
      <Outlet />
    </Suspense>
  )
}

export function ProtectedStudentRoute() {
  const { status, session, sessionEndReason, refreshSession } = useAuthSession()
  const location = useLocation()

  if (status === 'checking') return <AuthChecking />
  if (status === 'error') {
    return (
      <main className="mx-auto grid min-h-[60vh] max-w-xl content-center gap-4 px-5 py-12 text-center">
        <DecorativeHeading text="Chưa xác minh được phiên đăng nhập" level={1} size="sm" />
        <p className="text-ink-secondary">
          Không thể khôi phục phiên đăng nhập. Vui lòng thử lại trước khi đăng nhập lại.
        </p>
        <button
          className="mx-auto min-h-11 rounded-xl bg-action-primary px-5 font-semibold text-white"
          onClick={() => void refreshSession().catch(() => undefined)}
        >
          Thử kết nối lại
        </button>
      </main>
    )
  }
  if (!session) {
    const returnTo = sanitizeReturnTo(`${location.pathname}${location.search}${location.hash}`)
    const revoked =
      sessionEndReason === 'revoked' ||
      new URLSearchParams(location.search).get('sessionRevoked') === '1'
    const invalid = sessionEndReason === 'invalid'
    return (
      <Navigate
        replace
        to={`/login?returnTo=${encodeURIComponent(returnTo)}${revoked ? '&sessionRevoked=1' : invalid ? '&sessionInvalid=1' : ''}`}
      />
    )
  }
  if (session.role === 'ADMIN') return <Navigate replace to="/admin" />
  return <Outlet />
}

export function ProtectedAdminRoute() {
  const { status, session, sessionEndReason, refreshSession } = useAuthSession()
  const location = useLocation()
  if (status === 'checking') return <AuthChecking />
  if (status === 'error') {
    return (
      <main className="mx-auto grid min-h-[60vh] max-w-xl content-center gap-4 px-5 py-12 text-center">
        <DecorativeHeading text="Chưa xác minh được quyền quản trị" level={1} size="sm" />
        <p className="text-ink-secondary">
          Không thể kiểm tra quyền truy cập. Hãy thử khôi phục phiên trước khi tiếp tục.
        </p>
        <button
          className="mx-auto min-h-11 rounded-xl bg-action-primary px-5 font-semibold text-white"
          onClick={() => void refreshSession().catch(() => undefined)}
        >
          Thử kết nối lại
        </button>
      </main>
    )
  }
  if (!session) {
    const returnTo = sanitizeReturnTo(`${location.pathname}${location.search}${location.hash}`)
    const revoked = sessionEndReason === 'revoked'
    return (
      <Navigate
        replace
        to={`/login?returnTo=${encodeURIComponent(returnTo)}${revoked ? '&sessionRevoked=1' : ''}`}
      />
    )
  }
  if (session.role !== 'ADMIN') return <Navigate replace to="/student" />
  return <Outlet />
}

export const authRoutes = [
  { path: '/login', element: <ApiLoginPage /> },
  { path: '/register', element: <ApiRegisterPage /> },
  { path: '/forgot-password', element: <ApiForgotPasswordPage /> },
  { path: '/reset-password', element: <ApiResetPasswordPage /> },
]

export const studentRoutes = [
  {
    element: <ProtectedStudentRoute />,
    children: [
      {
        element: <StudentRouteBoundary />,
        children: [
          { path: '/student', element: <StudentDashboardPage /> },
          { path: '/student/courses', element: <StudentCoursesPage /> },
          { path: '/student/progress', element: <StudentProgressPage /> },
          { path: '/student/orders', element: <StudentOrdersPage /> },
          { path: '/student/orders/:id', element: <StudentOrderDetailPage /> },
          { path: '/student/courses/:courseId/renew', element: <CourseRenewalPage /> },
          { path: '/student/profile', element: <StudentProfilePage /> },
          { path: '/student/security/password', element: <StudentPasswordPage /> },
          { path: '/student/security/sessions', element: <StudentSessionsPage /> },
          { path: '/learn/courses/:courseId', element: <LearningCoursePage /> },
          {
            path: '/learn/courses/:courseId/sections/:sectionId',
            element: <LearningSectionPage />,
          },
          { path: '/learn/lessons/:lessonId', element: <LearningLessonPage /> },
          { path: '/learn/exercises/:exerciseId', element: <LearningExercisePage /> },
          { path: '/learn/quizzes/:attemptId', element: <LearningQuizPage /> },
          { path: '/learn/quizzes/:attemptId/result', element: <LearningQuizResultPage /> },
          { path: '/checkout/:orderContext', element: <CheckoutPage /> },
          { path: '/orders/:id/pending', element: <OrderPendingPage /> },
          { path: '/orders/:id/result', element: <OrderResultPage /> },
        ],
      },
    ],
  },
  {
    element: <ProtectedAdminRoute />,
    children: [
      {
        path: '/admin',
        element: (
          <Suspense fallback={<AdminRouteLoading />}>
            <AdminDashboardPage />
          </Suspense>
        ),
      },
      {
        path: '/admin/*',
        element: (
          <Suspense fallback={<AdminRouteLoading />}>
            <AdminWorkspacePage />
          </Suspense>
        ),
      },
    ],
  },
]
