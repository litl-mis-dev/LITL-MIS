import { cachedGet } from './api'

export const getDashboardStats = () => cachedGet('/dashboard').then(res => res.data)