const express = require('express');
const router = express.Router();
const { auth, checkRole } = require('../middleware/auth');
const AppUsage = require('../models/AppUsage');
const portalDevice = require('../utils/portalDevice');

router.post('/open', auth, checkRole('生徒'), async (req, res) => {
  try {
    const usage = await AppUsage.recordOpen(req.user.id, portalDevice(req));
    if (!usage) {
      return res.status(403).json({ error: '生徒アカウントのみ利用回数を記録できます' });
    }
    res.status(201).json({ success: true, recorded: usage.recorded });
  } catch (error) {
    console.error('Record app usage error:', error);
    res.status(500).json({ error: '利用回数の記録に失敗しました' });
  }
});

router.post('/device', auth, checkRole('生徒'), async (req, res) => {
  try {
    if (!await AppUsage.recordDevice(req.user.id, portalDevice(req))) {
      return res.status(403).json({ error: '生徒アカウントのみ利用端末を記録できます' });
    }
    res.status(204).end();
  } catch (error) {
    console.error('Record portal device error:', error);
    res.status(500).json({ error: '利用端末の記録に失敗しました' });
  }
});

module.exports = router;
