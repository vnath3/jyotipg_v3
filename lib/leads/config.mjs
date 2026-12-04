// Jyoti Girls PG lead pipeline: the single source of truth for allowed values.
// Ported from the Vardhaman Academy leads engine; the shape is the same so the two
// can later become one shared package with a settings file per client.

export const CLIENT = { name: 'Jyoti Girls PG', whatsapp: '919922333305', maps: 'https://www.google.com/maps/dir/?api=1&destination=19.864283,75.332836', rent: '₹5,000 per bed/month (twin sharing)' };

// Public offer facts, shared by /api/availability so AI agents and the site quote the same numbers.
// Change price or add a sharing type here (and in the homepage JSON-LD and public/llms.txt).
export const OFFER = {
  sharing: 'twin', beds_per_room: 2, rent_inr_per_month: 5000, deposit_months: 1,
  meals_included: false, audience: 'female students',
  enquire: { whatsapp: 'https://wa.me/919922333305', phone: '+919922333305', web: 'https://jyotipg.netlify.app/' }
};

// Limits for /api/visit-request (AI agents). Per caller IP, plus a daily cap for the whole endpoint
// so a misbehaving agent can never flood the sheet.
export const AGENT_LIMITS = { per_ip_per_hour: 5, total_per_day: 40 };

export const STATUSES = ['new', 'contacted', 'visit_booked', 'visited', 'token_paid', 'moved_in', 'lost'];
export const STATUS_LABELS = {
  new: 'New', contacted: 'Contacted', visit_booked: 'Visit booked', visited: 'Visited',
  token_paid: 'Token paid', moved_in: 'Moved in', lost: 'Lost'
};
// Order of the pipeline, used to count how many leads reached each stage.
export const STAGES = ['contacted', 'visit_booked', 'visited', 'token_paid', 'moved_in'];

export const COLLEGES = { deogiri: 'Deogiri', diems: 'DIEMS', other: 'Other' };
export const MOVE_IN = { this_month: 'This month', next_month: 'Next month', later: 'Later' };
export const CHANNELS = {
  website: 'Website form', whatsapp: 'WhatsApp', call: 'Phone call', walk_in: 'Walk-in',
  referral: 'Referral', listing: 'Listing site', agent: 'AI assistant', other: 'Other'
};
export const LOST_REASONS = {
  price: 'Rent too high', no_food: 'Wanted food included', sharing: 'Wanted different sharing',
  distance: 'Too far', chose_other: 'Chose another PG', parents: 'Parents said no',
  no_answer: 'Not answering', other: 'Other'
};
export const FORM_TYPES = ['availability', 'visit', 'chat'];
export const BED_STATUSES = { free: 'Free', reserved: 'Reserved', occupied: 'Occupied' };

export const CONSENT_VERSION = '2026-11-29';
export const STALE_HOURS = 24;          // a lead still "new" after this long is flagged red
export const CALL_TARGET_MIN = 60;      // goal: first call within an hour
export const FOLLOW_UP_HOURS = 24;      // nudge after a visit with no decision
export const DEVICES = ['mobile', 'desktop', 'tablet'];
export const EVENT_TYPES = ['form_view', 'cta'];
export const CTA_ACTIONS = ['whatsapp', 'call', 'map'];
export const IST_OFFSET_MIN = 330;

// Enrollment (resident joining form). Documents live in private Netlify Blobs; the sheet keeps the record.
export const ENROLL_STATUSES = { pending: 'Waiting for you', approved: 'Approved', rejected: 'Rejected' };
export const RELATIONS = { mother: 'Mother', father: 'Father', guardian: 'Guardian', other: 'Other' };
export const DOC_KINDS = { aadhaar: 'Masked Aadhaar', college_id: 'College ID', photo: 'Photo' };
export const REQUIRED_DOCS = ['aadhaar', 'college_id'];
export const ENROLL_CONSENT_VERSION = '2026-11-29';
export const DEFAULT_RENT = 5000;

// Always append new columns at the end so existing sheet rows stay aligned.
export const LEAD_COLUMNS = ['id', 'created_at', 'name', 'phone', 'college', 'move_in', 'channel', 'form_type',
  'source', 'utm_source', 'utm_medium', 'utm_campaign', 'consent_version', 'status', 'notes', 'updated_at',
  'city', 'region', 'device', 'visit_at', 'bed_id', 'lost_reason', 'contacted_at', 'repeats'];
export const EVENT_COLUMNS = ['ts', 'type', 'action', 'page'];
export const BED_COLUMNS = ['bed_id', 'room', 'status', 'lead_id', 'resident', 'free_from', 'notes', 'updated_at'];
export const ENROLL_COLUMNS = ['id', 'created_at', 'status', 'name', 'phone', 'dob', 'email', 'address', 'college', 'course',
  'parent_name', 'parent_relation', 'parent_phone', 'move_in_date', 'aadhaar_last4', 'docs', 'minor', 'parent_consent',
  'consent_version', 'lead_id', 'bed_id', 'rent', 'deposit', 'rent_due_day', 'notes', 'reviewed_at', 'updated_at',
  'moved_out_at', 'deposit_outcome'];
