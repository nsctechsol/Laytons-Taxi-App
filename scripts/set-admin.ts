import { db, hashPassword } from '../server/db.ts';

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', reject);
  });
}

const input = await readStdin();
const [currentRaw = '', emailRaw = '', password = ''] = input.split('\n');
const currentEmail = currentRaw.trim().toLowerCase();
const email = (emailRaw.trim() || currentRaw.trim()).toLowerCase();

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Enter a real email address.');
  process.exit(1);
}
if (password.length < 10) {
  console.error('Use a password of at least 10 characters.');
  process.exit(1);
}
if (password === 'Admin@123456') {
  console.error('Choose a password that is not the original office password.');
  process.exit(1);
}

const admins = db.prepare(`SELECT id, email FROM users WHERE role = 'admin' ORDER BY id`).all() as Array<{
  id: number;
  email: string | null;
}>;
const match = admins.find((row) => (row.email || '').toLowerCase() === currentEmail);
const target = match || (admins.length === 1 ? admins[0] : undefined);
if (!target) {
  console.error('No office account matches that email.');
  process.exit(1);
}

const taken = db.prepare(`SELECT id FROM users WHERE lower(email) = ? AND id != ?`).get(email, target.id) as
  | { id: number }
  | undefined;
if (taken) {
  console.error('That email is already used by another account.');
  process.exit(1);
}

db.prepare(
  `UPDATE users SET email = ?, password_hash = ?, updated_at = datetime('now') WHERE id = ?`
).run(email, hashPassword(password), target.id);

console.log(`Office login updated. Sign in at /admin with ${email}.`);
