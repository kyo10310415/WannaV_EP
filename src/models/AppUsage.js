const db = require('../config/database');
const { sessionMinutes } = require('../config/portal');

const RECORD_DEVICE = `
  INSERT INTO portal_device_days (user_id, activity_date, device_type, last_used_at)
  SELECT user_id, (statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date, $2, statement_timestamp()
  FROM activity
  ON CONFLICT (user_id, activity_date, device_type) DO UPDATE
  SET last_used_at = GREATEST(portal_device_days.last_used_at, EXCLUDED.last_used_at)
  RETURNING user_id
`;

class AppUsage {
  // Tool pages record the device without adding a Portal Session or Active Day.
  static async recordDevice(userId, deviceType) {
    const result = await db.query(`
      WITH activity AS (
        SELECT id AS user_id FROM users WHERE id = $1 AND role = '生徒'
      )
      ${RECORD_DEVICE}
    `, [userId, deviceType]);
    return result.rows.length > 0;
  }

  // Playback only extends a live session. Never starts/counts a session or revives an idle one.
  static async recordActivity(userId, deviceType = 'unknown') {
    await db.query(`
      WITH activity AS (
        UPDATE portal_visit_state s
        SET last_activity_at = GREATEST(s.last_activity_at, statement_timestamp())
        FROM users u
        WHERE s.user_id = $1 AND u.id = s.user_id AND u.role = '生徒'
          AND s.last_activity_at > statement_timestamp() - $3 * INTERVAL '1 minute'
        RETURNING s.user_id, s.last_activity_at
      ), device_access AS (
        ${RECORD_DEVICE}
      )
      INSERT INTO portal_active_days (user_id, activity_date)
      SELECT user_id, (last_activity_at AT TIME ZONE 'Asia/Tokyo')::date FROM activity
      ON CONFLICT (user_id, activity_date) DO NOTHING
    `, [userId, deviceType, sessionMinutes()]);
  }

  static async recordOpen(userId, deviceType = 'unknown') {
    const result = await db.query(`
      WITH activity AS (
        INSERT INTO portal_visit_state
          (user_id, last_activity_at, visit_started_at, last_event_started_visit)
        SELECT id, statement_timestamp(), statement_timestamp(),
          NOT EXISTS (
            SELECT 1 FROM app_usage_daily old
            WHERE old.user_id = users.id
              AND old.last_opened_at > statement_timestamp() - $3 * INTERVAL '1 minute'
          )
        FROM users WHERE id = $1 AND role = '生徒'
        ON CONFLICT (user_id) DO UPDATE SET
          last_event_started_visit =
            portal_visit_state.last_activity_at <= statement_timestamp() - $3 * INTERVAL '1 minute',
          visit_started_at = CASE
            WHEN portal_visit_state.last_activity_at <= statement_timestamp() - $3 * INTERVAL '1 minute'
            THEN statement_timestamp() ELSE portal_visit_state.visit_started_at END,
          last_activity_at = GREATEST(portal_visit_state.last_activity_at, statement_timestamp())
        RETURNING user_id, last_activity_at, last_event_started_visit
      ), device_access AS (
        ${RECORD_DEVICE}
      ), active_day AS (
        INSERT INTO portal_active_days (user_id, activity_date)
        SELECT user_id, (last_activity_at AT TIME ZONE 'Asia/Tokyo')::date FROM activity
        ON CONFLICT (user_id, activity_date) DO NOTHING
        RETURNING user_id
      ), counted AS (
      INSERT INTO app_usage_daily (user_id, usage_date, open_count, last_opened_at)
      SELECT
        user_id,
        (last_activity_at AT TIME ZONE 'Asia/Tokyo')::date,
        1,
        last_activity_at
      FROM activity WHERE last_event_started_visit
      ON CONFLICT (user_id, usage_date)
      DO UPDATE SET
        open_count = app_usage_daily.open_count + 1,
        last_opened_at = EXCLUDED.last_opened_at
      RETURNING usage_date, open_count, last_opened_at
      )
      SELECT activity.last_event_started_visit AS recorded, counted.*
      FROM activity LEFT JOIN counted ON true
    `, [userId, deviceType, sessionMinutes()]);
    return result.rows[0] || null;
  }
}

module.exports = AppUsage;
