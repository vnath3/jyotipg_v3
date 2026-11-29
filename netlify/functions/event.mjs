import { handleEvent } from '../../lib/leads/handlers.mjs';
import { getStore } from '../../lib/leads/runtime.mjs';
export default request => handleEvent(request, { store: getStore() });
export const config = { path: '/api/event' };
