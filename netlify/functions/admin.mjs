import { handleAdmin } from '../../lib/leads/handlers.mjs';
import { getStore } from '../../lib/leads/runtime.mjs';
export default request => handleAdmin(request, { store: getStore() });
export const config = { path: '/api/admin/*' };
