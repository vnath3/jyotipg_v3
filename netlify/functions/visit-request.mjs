import { handleVisitRequest } from '../../lib/leads/handlers.mjs';
import { getStore } from '../../lib/leads/runtime.mjs';
export default request => handleVisitRequest(request, { store: getStore() });
export const config = { path: '/api/visit-request' };
