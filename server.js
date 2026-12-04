require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { createTables } = require('./src/models/schema');
const { startAllSchedulers } = require('./src/utils/scheduler');
const User = require('./src/models/User');
const { legacyToolsEnabled } = require('./src/config/toolAvailability');

const app = express();
const PORT = process.env.PORT || 3000;

// ===== アップロードディレクトリ設定 =====
// Render Disk を使う場合は環境変数 UPLOAD_DIR=/var/data/uploads を設定
// ローカル開発時はデフォルトの ./uploads を使用
const UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(__dirname, 'uploads');
const THUMBS_DIR = path.join(UPLOAD_DIR, 'thumbs');
const CHARACTERS_DIR = path.join(UPLOAD_DIR, 'characters');

// グローバルに公開（admin.js / thumbnail.js から参照）
global.UPLOAD_DIR  = UPLOAD_DIR;
global.THUMBS_DIR  = THUMBS_DIR;
global.CHARACTERS_DIR = CHARACTERS_DIR;

// Middleware
app.use(cors());
app.use(express.json({ inflate: false }));
app.use(express.urlencoded({ extended: true, inflate: false }));

// Static files
app.use(express.static('public'));
app.use('/uploads', require('./src/middleware/objectMediaRedirect'), require('./src/middleware/portalAccess').protectMedia, express.static(UPLOAD_DIR, {
  setHeaders: res => {
    if (require('./src/config/portal').paymentEnabled()) res.set('Cache-Control', 'private, no-store');
  }
}));

// Dedicated read-only integration, independently authenticated.
app.use('/integrations/chatgpt/v1', require('./chatgpt-readonly/reader.cjs').expressHandler({
  catalog: require('./chatgpt-readonly/catalog.json'), pool: require('./src/config/database').pool
}));

// Routes
app.use('/api/auth/password-reset', require('./src/routes/passwordReset'));
app.get(['/forgot-password', '/reset-password'], (_req, res) => res.set({
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"
}).sendFile(path.join(__dirname, 'views', 'password-reset.html')));
app.use('/api/auth/recovery-email',require('./src/routes/recoveryEmail'));
app.get('/recovery-email',(_req,res)=>res.set('Cache-Control','no-store').sendFile(path.join(__dirname,'views','recovery-email.html')));
app.use('/api/auth', require('./src/routes/auth'));
app.use('/api/lessons', require('./src/routes/lessons'));
app.use('/api/student-journey', require('./src/routes/studentJourney'));
app.use('/api/progress', require('./src/routes/progress'));
app.use('/api/admin', require('./src/routes/admin'));
app.use('/api/notion', require('./src/routes/notion'));
app.use('/api/central', require('./src/routes/central'));
app.use('/api/social-metrics', require('./src/routes/socialMetrics'));
app.use('/api/students', require('./src/routes/students'));
app.use('/api/characters', require('./src/routes/characters'));
app.use('/api/portal', require('./src/routes/portal'));
app.use('/api/usage', require('./src/routes/usage'));
app.use('/api/tools/vtube-studio', require('./src/routes/tools').createToolRouter('vtube-studio'));
app.use('/api/tools/streaming-gear', require('./src/routes/tools').createToolRouter('streaming-gear'));
app.use('/api/tools/kanau', require('./src/routes/tools').createToolRouter('kanau'));
app.use('/api/tools/youtube-analyst', require('./src/routes/tools').createToolRouter('youtube-analyst'));
app.use('/api/tools/youtube-game-strategy', require('./src/routes/tools').createToolRouter('youtube-game-strategy'));
app.use('/api/tools', require('./src/routes/tools'));
app.get('/tools', (_req, res) => res.sendFile(path.join(__dirname, 'views', 'tools.html')));
function legacyToolPage(view) {
  return (_req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!legacyToolsEnabled()) return res.redirect('/tools');
    res.sendFile(path.join(__dirname, 'views', view));
  };
}
app.get('/tools/obs-master', legacyToolPage('obs-master.html'));
app.get('/tools/vtube-studio', legacyToolPage('vtube-studio-master.html'));
app.get('/tools/streaming-gear', legacyToolPage('streaming-gear.html'));
app.get('/tools/kanau', legacyToolPage('kanau.html'));
app.get('/tools/youtube-analyst', legacyToolPage('youtube-analyst.html'));
app.get('/tools/youtube-game-strategy', legacyToolPage('youtube-game-strategy.html'));

// Serve HTML pages
app.get('/', (req, res) => {
  // Existing logout flows return here after removing the Bearer token.
  res.clearCookie('portal_media', { path: '/', httpOnly: true, sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production' });
  res.sendFile(path.join(__dirname, 'views', 'login.html'));
});

app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'dashboard.html'));
});

app.get('/access-restricted', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'access-restricted.html'));
});

app.get('/lesson/:id', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'lesson.html'));
});

app.get('/special-contents', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'special-contents.html'));
});

app.get('/admin/accounts', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'admin-accounts.html'));
});

app.get('/admin/students-accounts', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'admin-students-accounts.html'));
});

app.get('/admin/contents', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'admin-contents.html'));
});

app.get('/admin/important-message', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'admin-important-message.html'));
});

app.get('/admin/users', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'admin-users.html'));
});

app.get('/students', (req, res) => {
  // 旧Notion全件一覧は大量DOM描画になるため、ページング対応済みの生徒管理へ統合する。
  res.redirect('/admin/student-management');
});

app.get('/admin/student-management', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'admin-student-management.html'));
});


app.get('/admin/surveys', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'admin-surveys.html'));
});


app.get('/admin/logs', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'admin-logs.html'));
});

app.get('/admin/schedule', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'admin-schedule.html'));
});

app.get('/admin/characters', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'admin-character-management.html'));
});

// Initialize database and create admin user
const initializeApp = async () => {
  try {
    console.log('🚀 Initializing WannaV ポータル...');
    
    // アップロードディレクトリ作成（Render Diskマウント後でも確実に存在させる）
    [UPLOAD_DIR, THUMBS_DIR, CHARACTERS_DIR].forEach(dir => {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
        console.log(`✅ Directory created: ${dir}`);
      }
    });
    console.log(`📂 Upload directory: ${UPLOAD_DIR}`);
    
    // Create tables
    await createTables();
    
    // Create default admin user if not exists
    const adminUsername = process.env.ADMIN_USERNAME || 'admin';
    const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
    const adminEmail    = `${adminUsername}@wannav.local`;

    const existingAdmin = await User.findByUsername(adminUsername);
    if (!existingAdmin) {
      await User.create(adminUsername, adminPassword, '管理者', '管理者');
      console.log(`✅ Admin user created: username=${adminUsername}`);
    }
    
    // Start all cron jobs
    startAllSchedulers();
    
    console.log('✅ App initialized successfully');
  } catch (error) {
    console.error('❌ Initialization error:', error);
    process.exit(1);
  }
};

// Start server
const startServer = async () => {
  await initializeApp();
  
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🎉 WannaV ポータル server running on http://0.0.0.0:${PORT}`);
  });
};

startServer();
