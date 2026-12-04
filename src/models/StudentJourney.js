const db = require('../config/database');

const XP_PER_CLEAR = 100;
const XP_PER_LEVEL = 500;
const GOALS = [
  { goal: 1, title: 'はじめの一歩' },
  { goal: 3, title: '配信のたまご' },
  { goal: 5, title: 'ステップアップ' },
  { goal: 10, title: '学びの探検家' },
];
const goalsJson = JSON.stringify(GOALS);
const level = xp => Math.floor(xp / XP_PER_LEVEL) + 1;

// Keep the progress and its award in the same transaction. The user row
// serializes successful completions across different lessons for each student.
async function saveCompletion(userId, saveProgress) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const student = await client.query(
      "SELECT id FROM users WHERE id = $1 AND role = '生徒' FOR NO KEY UPDATE", [userId]
    );
    const progress = await saveProgress(client);
    if (student.rows.length && progress?.completed === true) {
      await client.query(`
        WITH next_clear AS (
          SELECT COALESCE(MAX(position), 0) + 1 AS position
          FROM student_journey_clears WHERE user_id = $1
        )
        INSERT INTO student_journey_clears
          (user_id, lesson_id, lesson_created_at, lesson_title, position, xp, badge_title, retry)
        SELECT $1, l.id, COALESCE(l.created_at, '-infinity'), l.title, n.position, $3, g.title, $4
        FROM lessons l
        LEFT JOIN courses c ON c.id = l.course_id
        CROSS JOIN next_clear n
        LEFT JOIN jsonb_to_recordset($5::jsonb) AS g(goal integer, title text) ON g.goal = n.position
        WHERE l.id = $2 AND COALESCE(c.is_special_content, false) = false
        ON CONFLICT (user_id, lesson_id, lesson_created_at) DO NOTHING
      `, [userId, progress.lesson_id, XP_PER_CLEAR, Number(progress.quiz_failed_attempts) > 0, goalsJson]);
    }
    await client.query('COMMIT');
    return progress;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function get(userId, lessonId) {
  const { rows: [row] } = await db.query(`
    WITH clears AS (
      SELECT id, lesson_id, lesson_title, position, xp, badge_title, retry, shown_at
      FROM student_journey_clears WHERE user_id = $1
    ), totals AS (
      SELECT COUNT(*)::integer AS count, COALESCE(SUM(xp), 0)::integer AS xp,
        COALESCE(jsonb_agg(jsonb_build_object('goal', position, 'title', badge_title)
          ORDER BY position) FILTER (WHERE badge_title IS NOT NULL), '[]') AS badges
      FROM clears
    ), pending AS (
      SELECT *, COALESCE((SELECT SUM(previous.xp) FROM clears previous
        WHERE previous.position < receipt.position), 0)::integer AS xp_before
      FROM clears receipt
      WHERE shown_at IS NULL AND ($2::integer IS NULL OR lesson_id = $2)
      ORDER BY position LIMIT 1
    )
    SELECT j.guide_status, j.guide_step, u.student_journey_auto_guide AS auto_guide, totals.*,
      to_jsonb(pending) AS pending
    FROM users u
    LEFT JOIN student_journeys j ON j.user_id = u.id
    CROSS JOIN totals
    LEFT JOIN pending ON true
    WHERE u.id = $1 AND u.role = '生徒'
  `, [userId, lessonId ?? null]);
  if (!row) return null;

  const pending = row.pending;
  return {
    guide: { status: row.guide_status ?? 'not_started', step: row.guide_step ?? 0 },
    isNew: row.auto_guide === true,
    goals: GOALS,
    earned: { count: row.count, xp: row.xp, level: level(row.xp), badges: row.badges },
    pending: pending ? {
      id: String(pending.id),
      lessonId: pending.lesson_id,
      title: pending.lesson_title,
      xp: pending.xp,
      first: pending.position === 1,
      retry: pending.retry,
      levelBefore: level(pending.xp_before),
      levelAfter: level(pending.xp_before + pending.xp),
      badges: pending.badge_title ? [{ goal: pending.position, title: pending.badge_title }] : [],
    } : null,
  };
}

async function saveGuide(userId, action, step) {
  // A terminal decision wins across devices, and an old client cannot move
  // a guide back to an earlier step.
  await db.query(`
    INSERT INTO student_journeys (user_id, guide_status)
    SELECT id, CASE $2::text WHEN 'start' THEN 'started' WHEN 'skip' THEN 'skipped' ELSE 'not_started' END
    FROM users WHERE id = $1 AND role = '生徒'
    ON CONFLICT (user_id) DO UPDATE SET
      guide_status = CASE
        WHEN $2 = 'start' THEN 'started'
        WHEN $2 = 'complete' AND student_journeys.guide_step = 1 THEN 'completed'
        WHEN $2 = 'skip' THEN 'skipped'
        ELSE student_journeys.guide_status
      END,
      guide_step = CASE WHEN $2 = 'step' AND student_journeys.guide_status = 'started'
        THEN GREATEST(student_journeys.guide_step, $3::integer) ELSE student_journeys.guide_step END
    WHERE student_journeys.guide_status IN ('not_started', 'started')
  `, [userId, action, step ?? 0]);
}

async function markResultShown(userId, id) {
  await db.query(`
    UPDATE student_journey_clears SET shown_at = CURRENT_TIMESTAMP
    WHERE user_id = $1 AND id = $2 AND shown_at IS NULL
  `, [userId, id]);
}

module.exports = { XP_PER_CLEAR, goalsJson, saveCompletion, get, saveGuide, markResultShown };
