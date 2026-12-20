import type { SessionUser } from '../env';

export const canSeeBiz = (u: SessionUser) => ['admin', 'supervisor', 'brand_manager'].includes(u.role);
export const canSeeTickets = (u: SessionUser) => ['admin', 'supervisor', 'ops', 'warehouse'].includes(u.role);
export const seesOwn = (u: SessionUser) => u.role !== 'warehouse';
