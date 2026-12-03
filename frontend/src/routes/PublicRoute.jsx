import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { ROLE_HOME } from '../utils/roles'
import LogoLoader from '../components/LogoLoader'

export default function PublicRoute({ children }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return <LogoLoader label="Loading" fullScreen />
  }

  // Certificate verification, the Privacy Notice and the Terms are for
  // everyone, so signed-in users can open them too instead of being sent home.
  const openToAll = location.pathname.startsWith('/verify') || ['/privacy', '/terms'].includes(location.pathname)
  if (user && !openToAll) {
    const home = ROLE_HOME[user.role] ?? '/'
    return <Navigate to={home} replace />
  }

  return children
}