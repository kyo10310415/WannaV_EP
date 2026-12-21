const db = require('../config/database');
const { XP_PER_CLEAR, goalsJson } = require('./StudentJourney');

module.exports = async function createStudentJourneyTables() {
  await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS student_journey_auto_guide BOOLEAN NOT NULL DEFAULT false');
  await db.query(`
    CREATE TABLE IF NOT EXISTS student_journeys (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      guide_status TEXT NOT NULL DEFAULT 'not_started'
        CHECK (guide_status IN ('not_started', 'started', 'completed', 'skipped')),
      guide_step INTEGER NOT NULL DEFAULT 0 CHECK (guide_step BETWEEN 0 AND 1)
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS student_journey_clears (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lesson_id INTEGER NOT NULL,
      lesson_created_at TIMESTAMP NOT NULL,
      lesson_title TEXT NOT NULL,
      position INTEGER NOT NULL CHECK (position > 0),
      xp INTEGER NOT NULL CHECK (xp > 0),
      badge_title TEXT,
      retry BOOLEAN NOT NULL,
      awarded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      shown_at TIMESTAMP,
      UNIQUE (user_id, lesson_id, lesson_created_at),
      UNIQUE (user_id, position)
    )
  `);

  // Lesson identity is kept independently of lessons/progress so deleting a
  // lesson cannot delete a student's already earned XP and title.
  await db.query(`
    WITH historical AS (
      SELECT up.user_id, l.id AS lesson_id, COALESCE(l.created_at, '-infinity') AS lesson_created_at,
        l.title, up.completed_at, COALESCE(up.quiz_failed_attempts > 0, false) AS retry,
        COALESCE((SELECT MAX(position) FROM student_journey_clears
          WHERE user_id = up.user_id), 0) +
          ROW_NUMBER() OVER (PARTITION BY up.user_id ORDER BY up.completed_at NULLS LAST, l.id) AS position
      FROM user_progress up
      JOIN users u ON u.id = up.user_id AND u.role = '生徒'
      JOIN lessons l ON l.id = up.lesson_id
      LEFT JOIN courses c ON c.id = l.course_id
      WHERE up.completed = true AND COALESCE(c.is_special_content, false) = false
        AND NOT EXISTS (SELECT 1 FROM student_journey_clears
          WHERE user_id = up.user_id AND lesson_id = l.id
            AND lesson_created_at = COALESCE(l.created_at, '-infinity'))
    )
    INSERT INTO student_journey_clears
      (user_id, lesson_id, lesson_created_at, lesson_title, position, xp, badge_title, retry, awarded_at, shown_at)
    SELECT h.user_id, h.lesson_id, h.lesson_created_at, h.title, h.position, $1, g.title, h.retry,
      COALESCE(h.completed_at, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP
    FROM historical h
    LEFT JOIN jsonb_to_recordset($2::jsonb) AS g(goal integer, title text) ON g.goal = h.position
    ON CONFLICT DO NOTHING
  `, [XP_PER_CLEAR, goalsJson]);
};
