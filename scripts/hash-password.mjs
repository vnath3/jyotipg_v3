// Prints the value for ADMIN_PASSWORD_SHA256:  npm run -s hash -- "your password"
import { sha256 } from '../lib/leads/auth.mjs';
const pw = process.argv[2];
if (!pw || pw.length < 10) { console.error('Use a password of at least 10 characters.'); process.exit(1); }
console.log(sha256(pw));
