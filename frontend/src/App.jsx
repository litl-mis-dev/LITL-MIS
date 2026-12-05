import { Navigate, Route, Routes } from 'react-router-dom'
import './App.css'

import DashboardLayout from './pages/officers/DashboardLayout'
import MembersLayout from './pages/members/MembersLayout'
import DeveloperPanel from './pages/developer/DeveloperPanel'
import PageTitle from './components/PageTitle'
import DialogKeyboard from './components/ui/DialogKeyboard'

import ProtectedRoute from './routes/ProtectedRoute'
import PublicRoute from './routes/PublicRoute'

import { authRoutes } from './routes/AuthRoutes'
import { NotFound } from './pages/LegalPages'
import { officersRoutes } from './routes/OfficersRoutes'
import { memberRoutes } from './routes/MemberRoutes'
import { OFFICER_ROLES, MEMBER_SIDE_ROLES, DEVELOPER_ROLE } from './utils/roles'

function App() {
  return (
    <>
    <PageTitle />
    <DialogKeyboard />
    <Routes>
      {/* Public routes — redirect to home if already logged in */}
      {authRoutes.map((route) => (
        <Route
          key={route.path}
          path={route.path}
          element={<PublicRoute>{route.element}</PublicRoute>}
        />
      ))}

      {/* Officer section */}
      <Route
        path="/officers"
        element={
          <ProtectedRoute allowedRoles={OFFICER_ROLES}>
            <DashboardLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/officers/dashboard" replace />} />
        {officersRoutes.map((route) => (
          <Route
            key={route.path}
            path={route.path}
            element={
              route.module ? (
                <ProtectedRoute requiredModule={route.module} requiredLevel="VIEW">
                  {route.element}
                </ProtectedRoute>
              ) : (
                route.element
              )
            }
          />
        ))}
      </Route>

      {/* Member section */}
      <Route
        path="/members"
        element={
          <ProtectedRoute allowedRoles={['MEMBER', ...MEMBER_SIDE_ROLES]}>
            <MembersLayout />
          </ProtectedRoute>
        }
      >
        {memberRoutes.map((route) => (
          <Route
            key={route.index ? 'members-index' : route.path}
            index={route.index}
            path={route.path}
            element={route.element}
          />
        ))}
      </Route>

      {/* Developer account — first account on an empty system */}
      <Route
        path="/developer"
        element={
          <ProtectedRoute allowedRoles={[DEVELOPER_ROLE]}>
            <DeveloperPanel />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<NotFound />} />
    </Routes>
    </>
  )
}

export default App
