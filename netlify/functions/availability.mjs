import { handleAvailability } from '../../lib/leads/handlers.mjs';
import { getStore } from '../../lib/leads/runtime.mjs';
export default request => handleAvailability(request, { store: getStore() });
export const config = { path: '/api/availability' };
