const express = require('express');
const { hashPassword, verifyPassword, signToken } = require('../services/auth');

function createAuthRouter({ db, config, requireAuth }) {
  const router = express.Router();

  router.post('/signup', async (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const name = String(req.body?.name || '').trim();

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'A valid email address is required.' });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      }
      if (!name || name.length > 80) {
        return res.status(400).json({ error: 'Name is required (max 80 characters).' });
      }

      const existing = await db.get('SELECT id FROM users WHERE email = $1', [email]);
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }

      // Security (M1): Public signup ALWAYS creates 'fan' role regardless of request body
      const now = new Date().toISOString();
      const passwordHash = hashPassword(password);
      const inserted = await db.run(
        `INSERT INTO users (email, name, password_hash, role, created_at)
         VALUES ($1, $2, $3, 'fan', $4)
         RETURNING id, email, name, role, created_at`,
        [email, name, passwordHash, now]
      );

      const userRow = inserted.rows[0];
      const user = {
        id: Number(userRow.id),
        email: userRow.email,
        name: userRow.name,
        role: userRow.role,
      };
      const token = signToken(user, config.jwtSecret);

      return res.status(201).json({ token, user });
    } catch (err) {
      if (String(err.message || '').toLowerCase().includes('unique')) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }
      return res.status(500).json({ error: 'Failed to create account.' });
    }
  });

  router.post('/login', async (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }

      const row = await db.get(
        'SELECT id, email, name, password_hash, role FROM users WHERE email = $1',
        [email]
      );
      if (!row || !verifyPassword(password, row.password_hash)) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const user = {
        id: Number(row.id),
        email: row.email,
        name: row.name,
        role: row.role,
      };
      const token = signToken(user, config.jwtSecret);

      return res.status(200).json({ token, user });
    } catch {
      return res.status(500).json({ error: 'Login failed.' });
    }
  });

  router.get('/me', requireAuth, (req, res) => {
    return res.status(200).json({ user: req.user });
  });

  return router;
}

module.exports = { createAuthRouter };
