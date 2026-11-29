import { handleEnroll } from '../../lib/leads/handlers.mjs';
import { getStore } from '../../lib/leads/runtime.mjs';
import { getDocStore } from '../../lib/leads/docs.mjs';
export default async request => handleEnroll(request, { store: getStore(), docs: await getDocStore() });
export const config = { path: '/api/enroll' };
