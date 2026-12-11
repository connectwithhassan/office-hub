require('dotenv').config();
const express = require('express');
const http = require('http');
const https = require('https');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const nodemailer = require('nodemailer');
const initSqlJs = require('sql.js');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET || 'officehub_whatsapp_edition_2026';
const APP_URL = process.env.APP_URL || 'http://localhost:5173';
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();

const dataDir = path.join(__dirname, 'data');
const uploadsDir = path.join(__dirname, 'uploads');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(uploadsDir, { recursive: true });

const dbFile = path.join(dataDir, 'officehub_v2.sqlite');
let db = null;

function saveDatabase() {
  if (!db) return;
  fs.writeFileSync(dbFile, Buffer.from(db.export()));
}

function dbAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params.map((p) => (p === undefined ? null : p)));
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function dbGet(sql, params = []) {
  return dbAll(sql, params)[0] || null;
}

function dbRun(sql, params = []) {
  db.run(sql, params.map((p) => (p === undefined ? null : p)));
  const res = db.exec('SELECT last_insert_rowid() AS id');
  const lastInsertRowid = res.length && res[0].values.length ? res[0].values[0][0] : null;
  saveDatabase();
  return { lastInsertRowid };
}

function verifyGoogleToken(idToken) {
  return new Promise((resolve, reject) => {
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    https
      .get(url, (resp) => {
        let body = '';
        resp.on('data', (chunk) => (body += chunk));
        resp.on('end', () => {
          try {
            const info = JSON.parse(body);
            if (resp.statusCode !== 200 || !info.email) {
              return reject(new Error(info.error_description || 'Invalid Google token'));
            }
            if (GOOGLE_CLIENT_ID && info.aud !== GOOGLE_CLIENT_ID) {
              return reject(new Error('Google Client ID mismatch'));
            }
            resolve(info);
          } catch {
            reject(new Error('Failed to verify Google response'));
          }
        });
      })
      .on('error', reject);
  });
}

async function bootstrap() {
  const SQL = await initSqlJs();
  db = fs.existsSync(dbFile) ? new SQL.Database(fs.readFileSync(dbFile)) : new SQL.Database();

  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT DEFAULT 'member',
      status TEXT DEFAULT 'approved',
      auth_provider TEXT DEFAULT 'local',
      avatar_url TEXT,
      department TEXT DEFAULT 'General',
      about TEXT DEFAULT 'Available on OfficeHub',
      last_seen TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      is_dm INTEGER DEFAULT 0,
      dm_key TEXT,
      created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace_id INTEGER NOT NULL,
      channel_id INTEGER NOT NULL,
      sender_id INTEGER NOT NULL,
      content TEXT DEFAULT '',
      msg_type TEXT DEFAULT 'text',
      file_url TEXT,
      file_name TEXT,
      file_type TEXT,
      file_size INTEGER,
      extracted_links TEXT DEFAULT '[]',
      is_pinned INTEGER DEFAULT 0,
      status TEXT DEFAULT 'sent',
      reply_to_id INTEGER,
      created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
  `);

  // Safe migration for existing SQLite databases
  const userCols = dbAll('PRAGMA table_info(users)').map((c) => c.name);
  if (!userCols.includes('status')) {
    db.exec("ALTER TABLE users ADD COLUMN status TEXT DEFAULT 'approved'");
  }
  if (!userCols.includes('auth_provider')) {
    db.exec("ALTER TABLE users ADD COLUMN auth_provider TEXT DEFAULT 'local'");
  }
  if (!userCols.includes('avatar_url')) {
    db.exec('ALTER TABLE users ADD COLUMN avatar_url TEXT');
  }
  saveDatabase();

  // Seed Default HQ Workspace & Admin on First Boot
  if (!dbGet('SELECT id FROM workspaces LIMIT 1')) {
    const ws = dbRun('INSERT INTO workspaces (name, slug) VALUES (?, ?)', ['HQ Office', 'hq-office']);
    const wsId = ws.lastInsertRowid;

    const adminEmail = (process.env.ADMIN_EMAIL || 'admin@office.com').trim().toLowerCase();
    const adminPass = process.env.ADMIN_PASSWORD || 'admin123';
    const adminHash = bcrypt.hashSync(adminPass, 10);

    const admin = dbRun(
      'INSERT INTO users (workspace_id, name, email, password_hash, role, status, department, about) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [wsId, 'Office Admin', adminEmail, adminHash, 'superadmin', 'approved', 'Management', 'HQ Workspace Admin']
    );

    const groups = [
      ['General Office Group', 'Daily office updates, team chat & coordination'],
      ['Announcements', 'Official company notices & important alerts'],
      ['Documents & Links Hub', 'Contracts, PDFs, sheets & shared URLs']
    ];

    let firstGroupId = null;
    for (const [gName, gDesc] of groups) {
      const ch = dbRun('INSERT INTO channels (workspace_id, name, description, is_dm) VALUES (?, ?, ?, 0)', [
        wsId,
        gName,
        gDesc
      ]);
      if (!firstGroupId) firstGroupId = ch.lastInsertRowid;
    }

    if (firstGroupId) {
      dbRun(
        `INSERT INTO messages (workspace_id, channel_id, sender_id, content, msg_type, is_pinned, status)
         VALUES (?, ?, ?, ?, 'text', 1, 'read')`,
        [
          wsId,
          firstGroupId,
          admin.lastInsertRowid,
          'Assalam-o-Alaikum! OfficeHub WhatsApp Edition tayyar hai. Yahan aap Audio/Video Calls, Screen Share, Voice Notes, Documents, aur Links sab kuch real-time mein use kar sakte hain.'
        ]
      );
    }
    console.log('Seeded Default Workspace -> Login: admin@office.com / admin123');
  }

  startServer();
}

function startServer() {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: '*' } });

  app.use(cors());
  app.use(express.json({ limit: '15mb' }));
  app.use('/uploads', express.static(uploadsDir));

  const storage = multer.diskStorage({
    destination: (_, __, cb) => cb(null, uploadsDir),
    filename: (_, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}-${safe}`);
    }
  });
  const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });

  const smtpTransporter = process.env.SMTP_HOST
    ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    })
    : null;

  function signUserToken(user) {
    return jwt.sign(
      {
        id: user.id,
        workspace_id: user.workspace_id,
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status || 'approved'
      },
      JWT_SECRET,
      { expiresIn: '30d' }
    );
  }

  function formatUserPayload(user) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status || 'approved',
      department: user.department,
      about: user.about,
      avatar_url: user.avatar_url || null,
      workspace_id: user.workspace_id,
      workspace_name: user.workspace_name
    };
  }

  function authMiddleware(req, res, next) {
    const header = req.headers.authorization;
    if (!header) return res.status(401).json({ error: 'Token missing' });
    try {
      const decoded = jwt.verify(header.replace('Bearer ', ''), JWT_SECRET);
      const fresh = dbGet('SELECT id, workspace_id, name, email, role, status FROM users WHERE id = ?', [decoded.id]);
      if (!fresh) return res.status(401).json({ error: 'Account not found' });
      req.user = fresh;
      next();
    } catch {
      return res.status(401).json({ error: 'Session expired' });
    }
  }

  function approvedOnlyMiddleware(req, res, next) {
    if (req.user.status !== 'approved') {
      return res.status(403).json({ error: 'Admin approval pending. Jab tak Admin approve nahi karta, communities locked hain.' });
    }
    next();
  }

  function isAdminRole(role) {
    return role === 'admin' || role === 'superadmin';
  }

  function canAccessChannel(channel, userId, workspaceId, userStatus = 'approved') {
    if (userStatus !== 'approved') return false;
    if (!channel || Number(channel.workspace_id) !== Number(workspaceId)) return false;
    if (!Number(channel.is_dm)) return true;
    return String(channel.dm_key || '')
      .split('_')
      .map(Number)
      .includes(Number(userId));
  }

  function hydrateMessage(msgRow) {
    if (!msgRow) return null;
    let replyPreview = null;
    if (msgRow.reply_to_id) {
      const parent = dbGet(
        `SELECT m.id, m.content, m.file_name, m.msg_type, u.name AS sender_name
         FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`,
        [msgRow.reply_to_id]
      );
      if (parent) replyPreview = parent;
    }
    return {
      ...msgRow,
      extracted_links: JSON.parse(msgRow.extracted_links || '[]'),
      reply_preview: replyPreview
    };
  }

  // Public Auth Config
  app.get('/api/auth/config', (_, res) => {
    res.json({ googleClientId: GOOGLE_CLIENT_ID });
  });

  // ICE / STUN / TURN Config for WebRTC Calls
  app.get('/api/rtc-config', authMiddleware, approvedOnlyMiddleware, (_, res) => {
    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' }
    ];
    if (process.env.TURN_URL && process.env.TURN_USER && process.env.TURN_PASS) {
      iceServers.push({
        urls: process.env.TURN_URL,
        username: process.env.TURN_USER,
        credential: process.env.TURN_PASS
      });
    }
    res.json({ iceServers });
  });

  // Standard Email + Password Login
  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    const user = dbGet(
      `SELECT u.*, w.name AS workspace_name, w.slug AS workspace_slug
       FROM users u JOIN workspaces w ON w.id = u.workspace_id
       WHERE LOWER(u.email) = LOWER(?)`,
      [String(email || '').trim()]
    );

    if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) {
      return res.status(401).json({ error: 'Galat email ya password' });
    }

    if (user.status === 'rejected') {
      return res.status(403).json({ error: 'Aapki join request Admin ne reject kar di hai.' });
    }

    const token = signUserToken(user);
    res.json({ token, user: formatUserPayload(user) });
  });

  // Step 1: Google Sign-In Verification
  app.post('/api/auth/google', async (req, res) => {
    try {
      const { credential } = req.body || {};
      if (!credential) return res.status(400).json({ error: 'Google credential missing' });

      const gInfo = await verifyGoogleToken(credential);
      const cleanEmail = String(gInfo.email).trim().toLowerCase();

      const existing = dbGet(
        `SELECT u.*, w.name AS workspace_name
         FROM users u JOIN workspaces w ON w.id = u.workspace_id
         WHERE LOWER(u.email) = ?`,
        [cleanEmail]
      );

      if (existing) {
        if (existing.status === 'rejected') {
          return res.status(403).json({ error: 'Aapki request Admin ne reject kar di hai.' });
        }
        const token = signUserToken(existing);
        return res.json({
          needsSetup: false,
          token,
          user: formatUserPayload(existing)
        });
      }

      const setupToken = jwt.sign(
        {
          purpose: 'google_signup',
          email: cleanEmail,
          suggestedName: gInfo.name || cleanEmail.split('@')[0],
          avatar_url: gInfo.picture || null
        },
        JWT_SECRET,
        { expiresIn: '15m' }
      );

      return res.json({
        needsSetup: true,
        setupToken,
        email: cleanEmail,
        suggestedName: gInfo.name || '',
        avatar_url: gInfo.picture || null
      });
    } catch (err) {
      return res.status(401).json({ error: err.message || 'Google verification failed' });
    }
  });

  // Step 2: Complete First-Time Google Signup
  app.post('/api/auth/google/complete', (req, res) => {
    try {
      const { setupToken, name, department } = req.body || {};
      if (!setupToken) return res.status(400).json({ error: 'Setup session missing' });

      const decoded = jwt.verify(setupToken, JWT_SECRET);
      if (decoded.purpose !== 'google_signup' || !decoded.email) {
        return res.status(400).json({ error: 'Invalid signup session' });
      }

      const cleanName = String(name || '').trim();
      if (cleanName.length < 2) {
        return res.status(400).json({ error: 'Apna poora naam likhein (kam az kam 2 characters)' });
      }

      const cleanEmail = String(decoded.email).toLowerCase();
      if (dbGet('SELECT id FROM users WHERE LOWER(email) = ?', [cleanEmail])) {
        return res.status(400).json({ error: 'Account pehle se bana hua hai, dubara Sign in karein.' });
      }

      const defaultWs = dbGet('SELECT * FROM workspaces ORDER BY id ASC LIMIT 1');
      if (!defaultWs) return res.status(500).json({ error: 'No workspace configured' });

      const randomHash = bcrypt.hashSync(`google_${Date.now()}_${Math.random()}`, 10);
      const created = dbRun(
        `INSERT INTO users (workspace_id, name, email, password_hash, role, status, auth_provider, avatar_url, department)
         VALUES (?, ?, ?, ?, 'member', 'pending', 'google', ?, ?)`,
        [
          defaultWs.id,
          cleanName,
          cleanEmail,
          randomHash,
          decoded.avatar_url || null,
          String(department || 'General').trim() || 'General'
        ]
      );

      const newUser = dbGet(
        `SELECT u.*, w.name AS workspace_name
         FROM users u JOIN workspaces w ON w.id = u.workspace_id
         WHERE u.id = ?`,
        [created.lastInsertRowid]
      );

      io.to(`workspace_${defaultWs.id}`).emit('pending_users_updated', {
        id: newUser.id,
        name: newUser.name,
        email: newUser.email,
        department: newUser.department
      });

      const token = signUserToken(newUser);
      res.json({ token, user: formatUserPayload(newUser) });
    } catch {
      return res.status(401).json({ error: 'Signup session expire ho gaya hai, dubara Google se sign in karein.' });
    }
  });

  // Check Current User Status & Role
  app.get('/api/auth/me', authMiddleware, (req, res) => {
    const user = dbGet(
      `SELECT u.*, w.name AS workspace_name
       FROM users u JOIN workspaces w ON w.id = u.workspace_id
       WHERE u.id = ?`,
      [req.user.id]
    );
    if (!user) return res.status(404).json({ error: 'User not found' });
    const token = signUserToken(user);
    res.json({ token, user: formatUserPayload(user) });
  });

  app.post('/api/auth/change-password', authMiddleware, (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 5) {
      return res.status(400).json({ error: 'Naya password kam az kam 5 characters ka rakhein' });
    }
    const user = dbGet('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (!user || !bcrypt.compareSync(String(currentPassword || ''), user.password_hash)) {
      return res.status(400).json({ error: 'Mojooda password galat hai' });
    }
    dbRun('UPDATE users SET password_hash = ? WHERE id = ?', [bcrypt.hashSync(String(newPassword), 10), req.user.id]);
    res.json({ message: 'Password update ho gaya!' });
  });

  // Approved Staff Directory
  app.get('/api/users', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    const users = dbAll(
      "SELECT id, name, email, role, department, about, avatar_url, last_seen FROM users WHERE workspace_id = ? AND status = 'approved' ORDER BY name ASC",
      [req.user.workspace_id]
    );
    res.json(users);
  });

  // Admin: Change User Role (member <-> admin) & Department
  app.patch('/api/admin/users/:id/role', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    if (!isAdminRole(req.user.role)) return res.status(403).json({ error: 'Sirf Admin role change kar sakta hai' });

    const targetId = Number(req.params.id);
    const { role, department } = req.body || {};
    const allowedRoles = ['member', 'admin'];
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ error: 'Valid role select karein (member ya admin)' });
    }

    const target = dbGet('SELECT * FROM users WHERE id = ? AND workspace_id = ?', [targetId, req.user.workspace_id]);
    if (!target) return res.status(404).json({ error: 'User nahi mila' });

    if (target.role === 'superadmin') {
      return res.status(403).json({ error: 'Superadmin ka role change nahi kiya ja sakta' });
    }

    if (Number(target.id) === Number(req.user.id)) {
      return res.status(400).json({ error: 'Aap apna khud ka role change nahi kar sakte' });
    }

    const nextDept = department !== undefined && String(department).trim() ? String(department).trim() : target.department;
    dbRun('UPDATE users SET role = ?, department = ? WHERE id = ?', [role, nextDept, targetId]);

    io.to(`user_${targetId}`).emit('role_changed', { role, department: nextDept });
    io.to(`workspace_${req.user.workspace_id}`).emit('staff_updated', { id: targetId, role, department: nextDept });

    res.json({ id: targetId, role, department: nextDept });
  });

  // Admin: List Pending Google Signups
  app.get('/api/admin/pending-users', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    if (!isAdminRole(req.user.role)) return res.status(403).json({ error: 'Admin only' });
    const pending = dbAll(
      "SELECT id, name, email, department, avatar_url, created_at FROM users WHERE workspace_id = ? AND status = 'pending' ORDER BY id DESC",
      [req.user.workspace_id]
    );
    res.json(pending);
  });

  // Admin: Approve or Reject Pending User (with optional role choice)
  app.post('/api/admin/pending-users/:id/decision', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    if (!isAdminRole(req.user.role)) return res.status(403).json({ error: 'Admin only' });
    const targetId = Number(req.params.id);
    const { action, department, role } = req.body || {};

    const target = dbGet('SELECT * FROM users WHERE id = ? AND workspace_id = ?', [targetId, req.user.workspace_id]);
    if (!target) return res.status(404).json({ error: 'User request nahi mili' });

    const nextStatus = action === 'approve' ? 'approved' : 'rejected';
    const nextDept = department ? String(department).trim() : target.department;
    const nextRole = role === 'admin' ? 'admin' : 'member';

    dbRun('UPDATE users SET status = ?, department = ?, role = ? WHERE id = ?', [nextStatus, nextDept, nextRole, targetId]);

    io.to(`user_${targetId}`).emit('account_status_changed', { status: nextStatus, role: nextRole });
    io.to(`workspace_${req.user.workspace_id}`).emit('pending_users_updated', { id: targetId, status: nextStatus });
    if (nextStatus === 'approved') {
      io.to(`workspace_${req.user.workspace_id}`).emit('staff_updated', { id: targetId });
    }

    res.json({ id: targetId, status: nextStatus, role: nextRole });
  });

  // Admin: Create Staff Account by Email
  app.post('/api/admin/users', authMiddleware, approvedOnlyMiddleware, async (req, res) => {
    if (!isAdminRole(req.user.role)) return res.status(403).json({ error: 'Sirf Admin user bana sakta hai' });

    const { name, email, tempPassword, role, department } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(tempPassword || '').trim();

    if (!cleanName || !cleanEmail || !cleanPass) {
      return res.status(400).json({ error: 'Name, Email aur Password zaroori hain' });
    }
    if (dbGet('SELECT id FROM users WHERE LOWER(email) = ?', [cleanEmail])) {
      return res.status(400).json({ error: 'Yeh email pehle se registered hai' });
    }

    const hash = bcrypt.hashSync(cleanPass, 10);
    const created = dbRun(
      "INSERT INTO users (workspace_id, name, email, password_hash, role, status, department) VALUES (?, ?, ?, ?, ?, 'approved', ?)",
      [req.user.workspace_id, cleanName, cleanEmail, hash, role === 'admin' ? 'admin' : 'member', department || 'General']
    );

    let emailSent = false;
    if (smtpTransporter) {
      try {
        await smtpTransporter.sendMail({
          from: process.env.SMTP_FROM || process.env.SMTP_USER,
          to: cleanEmail,
          subject: 'OfficeHub Account Credentials',
          html: `<p>Salam <b>${cleanName}</b>, aapka OfficeHub account ready hai:</p>
                 <p><b>Link:</b> <a href="${APP_URL}">${APP_URL}</a><br/>
                 <b>Email:</b> ${cleanEmail}<br/>
                 <b>Password:</b> ${cleanPass}</p>`
        });
        emailSent = true;
      } catch (e) {
        console.error('SMTP warning:', e.message);
      }
    }

    const newUser = {
      id: created.lastInsertRowid,
      name: cleanName,
      email: cleanEmail,
      role: role === 'admin' ? 'admin' : 'member',
      department: department || 'General',
      about: 'Available on OfficeHub',
      last_seen: new Date().toISOString()
    };
    io.to(`workspace_${req.user.workspace_id}`).emit('staff_updated', newUser);
    res.json({ ...newUser, tempPassword: cleanPass, emailSent });
  });

  // SaaS Multi-Company Workspaces (Superadmin)
  app.get('/api/superadmin/workspaces', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    if (req.user.role !== 'superadmin') return res.status(403).json({ error: 'Superadmin only' });
    res.json(
      dbAll(`
        SELECT w.*,
          (SELECT COUNT(*) FROM users u WHERE u.workspace_id = w.id AND u.status = 'approved') AS user_count,
          (SELECT COUNT(*) FROM messages m WHERE m.workspace_id = w.id) AS message_count
        FROM workspaces w ORDER BY w.id DESC
      `)
    );
  });

  app.post('/api/superadmin/workspaces', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    if (req.user.role !== 'superadmin') return res.status(403).json({ error: 'Superadmin only' });
    const { companyName, adminName, adminEmail, adminPassword } = req.body || {};
    if (!companyName || !adminName || !adminEmail || !adminPassword) {
      return res.status(400).json({ error: 'Tamam fields required hain' });
    }
    const cleanEmail = String(adminEmail).trim().toLowerCase();
    if (dbGet('SELECT id FROM users WHERE LOWER(email) = ?', [cleanEmail])) {
      return res.status(400).json({ error: 'Yeh email pehle se registered hai' });
    }

    const slug = `${String(companyName).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.floor(100 + Math.random() * 900)}`;
    const ws = dbRun('INSERT INTO workspaces (name, slug) VALUES (?, ?)', [String(companyName).trim(), slug]);
    const wsId = ws.lastInsertRowid;

    dbRun(
      "INSERT INTO users (workspace_id, name, email, password_hash, role, status, department) VALUES (?, ?, ?, ?, 'admin', 'approved', 'Management')",
      [wsId, String(adminName).trim(), cleanEmail, bcrypt.hashSync(String(adminPassword), 10)]
    );

    ['General Office Group', 'Announcements', 'Documents & Links Hub'].forEach((chName) => {
      dbRun('INSERT INTO channels (workspace_id, name, description, is_dm) VALUES (?, ?, ?, 0)', [
        wsId,
        chName,
        `${companyName} ${chName}`
      ]);
    });

    res.json({ companyName, adminEmail: cleanEmail, adminPassword });
  });

  // Chats List
  app.get('/api/channels', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    const allChannels = dbAll('SELECT * FROM channels WHERE workspace_id = ? ORDER BY id ASC', [
      req.user.workspace_id
    ]);

    const usersMap = {};
    dbAll("SELECT id, name, email, role, department, about, last_seen FROM users WHERE workspace_id = ? AND status = 'approved'", [
      req.user.workspace_id
    ]).forEach((u) => {
      usersMap[u.id] = u;
    });

    const enriched = allChannels
      .filter((ch) => canAccessChannel(ch, req.user.id, req.user.workspace_id, req.user.status))
      .map((ch) => {
        const lastMsg = dbGet(
          `SELECT m.content, m.file_name, m.msg_type, m.created_at, u.name AS sender_name
           FROM messages m JOIN users u ON u.id = m.sender_id
           WHERE m.channel_id = ? ORDER BY m.id DESC LIMIT 1`,
          [ch.id]
        );

        let base = { ...ch, last_message: lastMsg || null };
        if (Number(ch.is_dm)) {
          const ids = String(ch.dm_key).split('_').map(Number);
          const otherId = ids.find((id) => id !== Number(req.user.id)) || Number(req.user.id);
          const other = usersMap[otherId];
          base = {
            ...base,
            display_name: other?.name || 'Direct Chat',
            other_user_id: otherId,
            other_user_role: other?.role || 'member',
            other_user_dept: other?.department || '',
            other_user_about: other?.about || '',
            other_last_seen: other?.last_seen || null
          };
        }
        return base;
      });

    enriched.sort((a, b) => {
      const ta = a.last_message?.created_at || a.created_at;
      const tb = b.last_message?.created_at || b.created_at;
      return tb.localeCompare(ta);
    });

    res.json(enriched);
  });

  app.post('/api/channels', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    if (!name) return res.status(400).json({ error: 'Group ka naam likhein' });

    const created = dbRun('INSERT INTO channels (workspace_id, name, description, is_dm) VALUES (?, ?, ?, 0)', [
      req.user.workspace_id,
      name,
      description
    ]);
    const ch = dbGet('SELECT * FROM channels WHERE id = ?', [created.lastInsertRowid]);
    io.to(`workspace_${req.user.workspace_id}`).emit('channel_created', ch);
    res.json(ch);
  });

  app.post('/api/channels/dm', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    const targetId = Number(req.body?.targetUserId);
    const targetUser = dbGet(
      "SELECT id, name, role, department, about, last_seen FROM users WHERE id = ? AND workspace_id = ? AND status = 'approved'",
      [targetId, req.user.workspace_id]
    );
    if (!targetUser) return res.status(404).json({ error: 'User nahi mila' });

    const dmKey = [Number(req.user.id), targetId].sort((a, b) => a - b).join('_');
    let ch = dbGet('SELECT * FROM channels WHERE workspace_id = ? AND is_dm = 1 AND dm_key = ?', [
      req.user.workspace_id,
      dmKey
    ]);

    if (!ch) {
      const created = dbRun(
        'INSERT INTO channels (workspace_id, name, description, is_dm, dm_key) VALUES (?, ?, ?, 1, ?)',
        [req.user.workspace_id, `dm-${dmKey}`, 'Direct Chat', dmKey]
      );
      ch = dbGet('SELECT * FROM channels WHERE id = ?', [created.lastInsertRowid]);
    }

    io.to(`user_${targetId}`).emit('dm_ready', { channel_id: ch.id });
    res.json({
      ...ch,
      display_name: targetUser.name,
      other_user_id: targetId,
      other_user_role: targetUser.role,
      other_user_dept: targetUser.department,
      other_user_about: targetUser.about,
      other_last_seen: targetUser.last_seen
    });
  });

  // Messages + Read Receipts
  app.get('/api/channels/:id/messages', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    const channel = dbGet('SELECT * FROM channels WHERE id = ?', [Number(req.params.id)]);
    if (!canAccessChannel(channel, req.user.id, req.user.workspace_id, req.user.status)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    dbRun(
      "UPDATE messages SET status = 'read' WHERE channel_id = ? AND sender_id != ? AND status != 'read'",
      [channel.id, req.user.id]
    );
    io.to(`workspace_${req.user.workspace_id}`).emit('messages_read', {
      channel_id: channel.id,
      reader_id: req.user.id
    });

    const rows = dbAll(
      `SELECT m.*, u.name AS sender_name, u.email AS sender_email
       FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.channel_id = ? ORDER BY m.id ASC LIMIT 400`,
      [channel.id]
    );
    res.json(rows.map(hydrateMessage));
  });

  app.post('/api/channels/:id/read', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    const channel = dbGet('SELECT * FROM channels WHERE id = ?', [Number(req.params.id)]);
    if (!canAccessChannel(channel, req.user.id, req.user.workspace_id, req.user.status)) return res.status(403).end();
    dbRun(
      "UPDATE messages SET status = 'read' WHERE channel_id = ? AND sender_id != ? AND status != 'read'",
      [channel.id, req.user.id]
    );
    io.to(`workspace_${req.user.workspace_id}`).emit('messages_read', {
      channel_id: channel.id,
      reader_id: req.user.id
    });
    res.json({ ok: true });
  });

  app.post('/api/messages/:id/pin', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    const msg = dbGet('SELECT * FROM messages WHERE id = ? AND workspace_id = ?', [
      Number(req.params.id),
      req.user.workspace_id
    ]);
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    const nextPin = Number(msg.is_pinned) ? 0 : 1;
    dbRun('UPDATE messages SET is_pinned = ? WHERE id = ?', [nextPin, msg.id]);
    io.to(`workspace_${req.user.workspace_id}`).emit('message_pinned', {
      id: msg.id,
      channel_id: msg.channel_id,
      is_pinned: nextPin
    });
    res.json({ id: msg.id, is_pinned: nextPin });
  });

  app.delete('/api/messages/:id', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    const msg = dbGet('SELECT * FROM messages WHERE id = ? AND workspace_id = ?', [
      Number(req.params.id),
      req.user.workspace_id
    ]);
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    if (Number(msg.sender_id) !== Number(req.user.id) && !isAdminRole(req.user.role)) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
    dbRun('DELETE FROM messages WHERE id = ?', [msg.id]);
    io.to(`workspace_${req.user.workspace_id}`).emit('message_deleted', { id: msg.id, channel_id: msg.channel_id });
    res.json({ deleted: true });
  });

  // Smart Vault
  app.get('/api/channels/:id/vault', authMiddleware, approvedOnlyMiddleware, (req, res) => {
    const channel = dbGet('SELECT * FROM channels WHERE id = ?', [Number(req.params.id)]);
    if (!canAccessChannel(channel, req.user.id, req.user.workspace_id, req.user.status)) return res.status(403).end();

    const rows = dbAll(
      `SELECT m.*, u.name AS sender_name FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.channel_id = ? ORDER BY m.id DESC`,
      [channel.id]
    );

    const files = rows
      .filter((r) => r.file_url && r.msg_type !== 'voice')
      .map((r) => ({
        id: r.id,
        file_url: r.file_url,
        file_name: r.file_name,
        file_type: r.file_type,
        file_size: r.file_size,
        caption: r.content,
        sender_name: r.sender_name,
        created_at: r.created_at
      }));

    const links = [];
    rows.forEach((r) => {
      JSON.parse(r.extracted_links || '[]').forEach((url) => {
        let domain = 'link';
        try {
          domain = new URL(url).hostname;
        } catch { }
        links.push({ id: `${r.id}_${url}`, url, domain, sender_name: r.sender_name, created_at: r.created_at });
      });
    });

    const pinned = rows.filter((r) => Number(r.is_pinned) === 1).map(hydrateMessage);
    res.json({ files, links, pinned });
  });

  // Upload Document, Image, Video, or Voice Note
  app.post('/api/upload', authMiddleware, approvedOnlyMiddleware, upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file selected' });
    res.json({
      file_url: `/uploads/${req.file.filename}`,
      file_name: req.file.originalname,
      file_type: req.file.mimetype,
      file_size: req.file.size
    });
  });

  // ================= SOCKET.IO =================
  const onlineSockets = new Map();

  function isUserOnline(userId) {
    for (const s of onlineSockets.values()) {
      if (Number(s.userId) === Number(userId)) return true;
    }
    return false;
  }

  function broadcastOnline(workspaceId) {
    const ids = new Set();
    for (const s of onlineSockets.values()) {
      if (Number(s.workspaceId) === Number(workspaceId)) ids.add(Number(s.userId));
    }
    io.to(`workspace_${workspaceId}`).emit('online_users', Array.from(ids));
  }

  io.use((socket, next) => {
    try {
      const decoded = jwt.verify(socket.handshake.auth?.token, JWT_SECRET);
      const fresh = dbGet('SELECT id, workspace_id, name, role, status FROM users WHERE id = ?', [decoded.id]);
      if (!fresh) return next(new Error('Unauthorized'));
      socket.user = fresh;
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const { id: userId, workspace_id: workspaceId, name: userName } = socket.user;
    socket.join(`user_${userId}`);

    const freshStatus = () => dbGet('SELECT status FROM users WHERE id = ?', [userId])?.status || 'pending';

    if (freshStatus() === 'approved') {
      socket.join(`workspace_${workspaceId}`);
      onlineSockets.set(socket.id, { userId, workspaceId });
      broadcastOnline(workspaceId);
    }

    socket.on('send_message', (payload = {}) => {
      if (freshStatus() !== 'approved') return;
      const channel = dbGet('SELECT * FROM channels WHERE id = ?', [Number(payload.channel_id)]);
      if (!canAccessChannel(channel, userId, workspaceId, 'approved')) return;

      const text = String(payload.content || '').trim();
      if (!text && !payload.file_url) return;

      const foundLinks = text.match(/(https?:\/\/[^\s]+)/g) || [];
      let initialStatus = 'sent';
      if (Number(channel.is_dm)) {
        const otherId = String(channel.dm_key)
          .split('_')
          .map(Number)
          .find((id) => id !== Number(userId));
        if (otherId && isUserOnline(otherId)) initialStatus = 'delivered';
      } else {
        initialStatus = 'delivered';
      }

      const inserted = dbRun(
        `INSERT INTO messages
         (workspace_id, channel_id, sender_id, content, msg_type, file_url, file_name, file_type, file_size, extracted_links, status, reply_to_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          workspaceId,
          channel.id,
          userId,
          text,
          payload.msg_type || 'text',
          payload.file_url || null,
          payload.file_name || null,
          payload.file_type || null,
          payload.file_size || null,
          JSON.stringify(foundLinks),
          initialStatus,
          payload.reply_to_id || null
        ]
      );

      const saved = dbGet(
        `SELECT m.*, u.name AS sender_name, u.email AS sender_email
         FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`,
        [inserted.lastInsertRowid]
      );
      const formatted = hydrateMessage(saved);

      if (Number(channel.is_dm)) {
        Array.from(new Set(String(channel.dm_key).split('_').map(Number))).forEach((uid) => {
          io.to(`user_${uid}`).emit('new_message', formatted);
        });
      } else {
        io.to(`workspace_${workspaceId}`).emit('new_message', formatted);
      }
    });

    socket.on('activity', ({ channel_id, type } = {}) => {
      if (freshStatus() !== 'approved') return;
      const channel = dbGet('SELECT * FROM channels WHERE id = ?', [Number(channel_id)]);
      if (!canAccessChannel(channel, userId, workspaceId, 'approved')) return;
      const evt = { channel_id: channel.id, user_id: userId, user_name: userName, type: type || 'typing' };
      if (Number(channel.is_dm)) {
        String(channel.dm_key)
          .split('_')
          .map(Number)
          .filter((uid) => uid !== Number(userId))
          .forEach((uid) => io.to(`user_${uid}`).emit('user_activity', evt));
      } else {
        socket.to(`workspace_${workspaceId}`).emit('user_activity', evt);
      }
    });

    socket.on('call:offer', ({ toUserId, callType, offer, channelId } = {}) => {
      if (freshStatus() !== 'approved') return;
      const target = dbGet("SELECT id, workspace_id FROM users WHERE id = ? AND status = 'approved'", [Number(toUserId)]);
      if (!target || Number(target.workspace_id) !== Number(workspaceId)) return;

      if (!isUserOnline(toUserId)) {
        socket.emit('call:unavailable', { toUserId, reason: 'User is currently offline' });
        return;
      }

      io.to(`user_${toUserId}`).emit('call:incoming', {
        fromUserId: userId,
        fromName: userName,
        callType: callType || 'audio',
        offer,
        channelId
      });
    });

    socket.on('call:answer', ({ toUserId, answer } = {}) => {
      io.to(`user_${toUserId}`).emit('call:answered', { fromUserId: userId, answer });
    });

    socket.on('call:ice-candidate', ({ toUserId, candidate } = {}) => {
      io.to(`user_${toUserId}`).emit('call:ice-candidate', { fromUserId: userId, candidate });
    });

    socket.on('call:reject', ({ toUserId, reason } = {}) => {
      io.to(`user_${toUserId}`).emit('call:rejected', { fromUserId: userId, reason: reason || 'Call declined' });
    });

    socket.on('call:end', ({ toUserId } = {}) => {
      io.to(`user_${toUserId}`).emit('call:ended', { fromUserId: userId });
    });

    socket.on('disconnect', () => {
      if (onlineSockets.has(socket.id)) {
        onlineSockets.delete(socket.id);
        dbRun("UPDATE users SET last_seen = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?", [userId]);
        broadcastOnline(workspaceId);
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`OfficeHub WhatsApp Edition Backend running at http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Boot error:', err);
  process.exit(1);
});
