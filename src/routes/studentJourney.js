const router = require('express').Router();
const { auth, checkRole } = require('../middleware/auth');
const Lesson = require('../models/Lesson');
const StudentJourney = require('../models/StudentJourney');

const isId = value => typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) &&
  Number(value) <= 2147483647;

router.use(auth, checkRole('生徒'), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

async function state(userId, lessonId) {
  const saved = await StudentJourney.get(userId, lessonId);
  if (!saved) return null;
  const lessons = await Lesson.getWithProgress(userId);
  const available = lessons.filter(lesson => lesson.can_access === true && lesson.completed !== true);
  const recent = available.filter(lesson => Number.isFinite(Date.parse(lesson.last_watched_at)))
    .sort((a, b) => Date.parse(b.last_watched_at) - Date.parse(a.last_watched_at))[0];
  const next = recent || available[0];
  return {
    ...saved,
    next: next ? {
      id: Number(next.id),
      title: next.title,
      resuming: Boolean(recent),
      duration: next.content_type === 'video' ? Number(next.duration) || null : null,
    } : null,
    lessonState: !lessons.length ? 'empty' : lessons.every(lesson => lesson.completed === true)
      ? 'complete' : next ? 'available' : 'locked',
  };
}

function route(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      console.error('Student journey error:', error.code || error.name);
      res.status(503).json({ error: '学習実績を利用できませんでした。時間をおいてお試しください。' });
    }
  };
}

async function respondState(req, res, lessonId) {
  const data = await state(req.user.id, lessonId);
  if (!data) return res.status(404).json({ error: '生徒のアカウントが見つかりません' });
  res.json(data);
}

router.get('/state', route(async (req, res) => {
  const { lessonId } = req.query;
  if (lessonId !== undefined && !isId(lessonId)) return res.sendStatus(400);
  await respondState(req, res, lessonId);
}));

router.post('/guide', route(async (req, res) => {
  const { action, step } = req.body || {};
  if (!['start', 'step', 'complete', 'skip'].includes(action) ||
      (action === 'step' && step !== 1)) return res.sendStatus(400);
  await StudentJourney.saveGuide(req.user.id, action, action === 'step' ? step : undefined);
  await respondState(req, res);
}));

router.post('/result-shown', route(async (req, res) => {
  if (!isId(req.body?.id)) return res.sendStatus(400);
  await StudentJourney.markResultShown(req.user.id, req.body.id);
  res.sendStatus(204);
}));

module.exports = router;
