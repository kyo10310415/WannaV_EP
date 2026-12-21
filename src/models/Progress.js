const db = require('../config/database');
const StudentJourney = require('./StudentJourney');

// Same population for the progress list, counters and usage summaries.
const ACTIVE_STUDENTS = `
  SELECT u.id FROM users u
  LEFT JOIN student_profiles sp ON sp.user_id = u.id
  LEFT JOIN notion_students ns ON ns.notion_page_id = sp.notion_page_id
  WHERE u.role = '生徒'
    AND COALESCE(ns.status, sp.status) IN ('アクティブ', 'レッスン準備中')
    AND COALESCE(ns.contract_plan, sp.contract_plan) IS DISTINCT FROM '永久会員'
`;

class Progress {
  static async recordView(userId, lessonId) {
    const result = await db.query(`
      INSERT INTO user_progress (user_id, lesson_id, view_count, last_watched_at)
      VALUES ($1, $2, 1, CURRENT_TIMESTAMP)
      ON CONFLICT (user_id, lesson_id) 
      DO UPDATE SET
        view_count = user_progress.view_count + 1,
        last_watched_at = CURRENT_TIMESTAMP
      RETURNING *
    `, [userId, lessonId]);
    return result.rows[0];
  }

  // 視聴率を更新（最大値のみ保存・下がらない）
  static async updateWatchPercent(userId, lessonId, percent) {
    const result = await db.query(`
      INSERT INTO user_progress (user_id, lesson_id, watch_percent, last_watched_at)
      VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
      ON CONFLICT (user_id, lesson_id)
      DO UPDATE SET
        watch_percent = GREATEST(user_progress.watch_percent, $3),
        last_watched_at = CURRENT_TIMESTAMP
      RETURNING *
    `, [userId, lessonId, Math.min(100, Math.max(0, Math.round(percent)))]);
    return result.rows[0];
  }

  // 動画視聴完了（クイズなしのレッスン用）
  static async completeByWatching(userId, lessonId) {
    return StudentJourney.saveCompletion(userId, async client => {
      const result = await client.query(`
        INSERT INTO user_progress (user_id, lesson_id, completed, watch_percent, last_watched_at, completed_at)
        VALUES ($1, $2, true, 100, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT (user_id, lesson_id)
        DO UPDATE SET
          completed = true,
          watch_percent = 100,
          last_watched_at = CURRENT_TIMESTAMP,
          completed_at = COALESCE(user_progress.completed_at, CURRENT_TIMESTAMP)
        RETURNING *
      `, [userId, lessonId]);
      return result.rows[0];
    });
  }

  static async completeQuiz(userId, lessonId, passed) {
    const saveProgress = async client => {
      const result = await client.query(`
        INSERT INTO user_progress (user_id, lesson_id, quiz_passed, quiz_attempts, completed, completed_at, quiz_failed_attempts)
        VALUES ($1, $2, $3, 1, $3, CASE WHEN $3 THEN CURRENT_TIMESTAMP ELSE NULL END, CASE WHEN $3 THEN 0 ELSE 1 END)
        ON CONFLICT (user_id, lesson_id)
        DO UPDATE SET
          quiz_passed = $3,
          quiz_attempts = user_progress.quiz_attempts + 1,
          quiz_failed_attempts = CASE
            WHEN COALESCE(user_progress.quiz_attempts, 0) = 0 THEN CASE WHEN $3 THEN 0 ELSE 1 END
            ELSE user_progress.quiz_failed_attempts + CASE WHEN $3 THEN 0 ELSE 1 END END,
          completed = $3,
          completed_at = CASE WHEN $3 THEN CURRENT_TIMESTAMP ELSE NULL END,
          last_watched_at = CURRENT_TIMESTAMP
        RETURNING *
      `, [userId, lessonId, passed]);
      return result.rows[0];
    };
    return passed ? StudentJourney.saveCompletion(userId, saveProgress) : saveProgress(db);
  }

  static async getUserProgress(userId) {
    const result = await db.query(`
      SELECT 
        l.id as lesson_id,
        l.title as lesson_title,
        c.title as course_title,
        up.completed,
        up.quiz_passed,
        up.last_watched_at,
        up.completed_at,
        up.quiz_attempts,
        COALESCE(up.watch_percent, 0) as watch_percent
      FROM user_progress up
      JOIN lessons l ON up.lesson_id = l.id
      JOIN courses c ON l.course_id = c.id
      WHERE up.user_id = $1
        AND COALESCE(c.is_special_content, false) = false
      ORDER BY c.order_index, l.order_index
    `, [userId]);
    return result.rows;
  }

  static async getProgressStats(userId) {
    const result = await db.query(`
      SELECT 
        COUNT(DISTINCT l.id) as total_lessons,
        COUNT(DISTINCT CASE WHEN up.completed THEN l.id END) as completed_lessons,
        ROUND(
          COUNT(DISTINCT CASE WHEN up.completed THEN l.id END)::numeric / 
          NULLIF(COUNT(DISTINCT l.id), 0) * 100, 2
        ) as completion_percentage
      FROM lessons l
      JOIN courses c ON c.id = l.course_id
      LEFT JOIN user_progress up ON l.id = up.lesson_id AND up.user_id = $1
      WHERE COALESCE(c.is_special_content, false) = false
    `, [userId]);
    return result.rows[0];
  }

  static async getCourseProgressStats(userId) {
    const result = await db.query(`
      SELECT
        c.id AS course_id,
        c.title AS course_title,
        COUNT(l.id)::integer AS total_lessons,
        COUNT(l.id) FILTER (WHERE COALESCE(up.completed, false))::integer AS completed_lessons,
        ROUND(
          COUNT(l.id) FILTER (WHERE COALESCE(up.completed, false))::numeric /
          NULLIF(COUNT(l.id), 0) * 100,
          2
        ) AS completion_percentage
      FROM courses c
      JOIN lessons l ON l.course_id = c.id
      LEFT JOIN user_progress up ON up.lesson_id = l.id AND up.user_id = $1
      WHERE COALESCE(c.is_special_content, false) = false
      GROUP BY c.id, c.title, c.order_index
      ORDER BY c.order_index, c.id
    `, [userId]);
    return result.rows;
  }

  static async getFreeSubjectViewAnalytics() {
    const result = await db.query(`
      SELECT
        l.id AS lesson_id,
        l.title AS lesson_title,
        l.order_index,
        COALESCE(
          SUM(COALESCE(up.view_count, 0)) FILTER (WHERE u.role = '生徒'),
          0
        )::integer AS total_views,
        COALESCE(
          JSONB_AGG(
            JSONB_BUILD_OBJECT(
              'userId', u.id,
              'studentNumber', u.username,
              'studentName', u.name,
              'viewCount', COALESCE(up.view_count, 0)
            )
            ORDER BY u.name, u.username
          ) FILTER (WHERE u.role = '生徒' AND COALESCE(up.view_count, 0) > 0),
          '[]'::jsonb
        ) AS student_views
      FROM lessons l
      JOIN courses c ON c.id = l.course_id
      LEFT JOIN user_progress up ON up.lesson_id = l.id
      LEFT JOIN users u ON u.id = up.user_id
      WHERE c.title = '自由科目'
        AND COALESCE(l.content_type, 'video') = 'video'
      GROUP BY l.id, l.title, l.order_index
      ORDER BY l.order_index, l.id
    `);
    return result.rows;
  }

  static async getAllUsersProgress({ limit = 50, offset = 0, search = '' } = {}) {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const term = String(search).trim().slice(0, 200);
    const params = [safeLimit, safeOffset];
    if (term) params.push(`%${term.replace(/[\\%_]/g, '\\$&')}%`);
    const result = await db.query(`
      WITH eligible_students AS (${ACTIVE_STUDENTS}), lesson_total AS (
        SELECT COUNT(*)::integer AS total_lessons
        FROM lessons l
        JOIN courses c ON c.id = l.course_id
        WHERE COALESCE(c.is_special_content, false) = false
      ), progress_by_user AS (
        SELECT
          up.user_id,
          COUNT(*) FILTER (
            WHERE up.completed = true
              AND COALESCE(c.is_special_content, false) = false
          )::integer AS completed_lessons,
          MAX(up.last_watched_at) AS last_activity
        FROM user_progress up
        JOIN lessons l ON l.id = up.lesson_id
        JOIN courses c ON c.id = l.course_id
        GROUP BY up.user_id
      ), active_days_by_user AS (
        SELECT user_id,
          BOOL_OR(activity_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date) AS active_today,
          COUNT(*)::integer AS monthly_active_days
        FROM portal_active_days
        WHERE activity_date BETWEEN DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date
          AND (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date
        GROUP BY user_id
      ), usage_by_user AS (
        SELECT
          user_id,
          COALESCE(SUM(open_count) FILTER (
            WHERE usage_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date
          ), 0)::integer AS daily_usage_count,
          COALESCE(SUM(open_count), 0)::integer AS monthly_usage_count
        FROM app_usage_daily
        WHERE usage_date >= DATE_TRUNC(
          'month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo'
        )::date
        GROUP BY user_id
      ), student_progress AS (
        SELECT
          u.id,
          COALESCE(ns.student_name, u.name) AS name,
          COALESCE(NULLIF(ns.student_number, ''), u.username) AS student_number,
          u.email,
          COALESCE(ns.status, sp.status, '未設定') AS contract_status,
          lt.total_lessons,
          COALESCE(p.completed_lessons, 0) AS completed_lessons,
          ROUND(
            COALESCE(p.completed_lessons, 0)::numeric /
            NULLIF(lt.total_lessons, 0) * 100,
            2
          ) AS completion_percentage,
          p.last_activity,
          CASE
            WHEN p.last_activity IS NULL THEN '未受講'
            WHEN p.last_activity < CURRENT_TIMESTAMP - INTERVAL '7 days' THEN '非アクティブ'
            WHEN p.last_activity < CURRENT_TIMESTAMP - INTERVAL '3 days' THEN '要注意'
            ELSE '活動中'
          END AS learning_status,
          CASE
            WHEN p.last_activity IS NULL THEN NULL
            ELSE GREATEST(0, CURRENT_DATE - p.last_activity::date)
          END AS days_since_activity,
          COALESCE(au.daily_usage_count, 0) AS daily_usage_count,
          COALESCE(au.monthly_usage_count, 0) AS monthly_usage_count,
          COALESCE(ad.active_today, false) AS active_today,
          COALESCE(ad.monthly_active_days, 0) AS monthly_active_days
        FROM users u
        LEFT JOIN student_profiles sp ON sp.user_id = u.id
        LEFT JOIN notion_students ns ON ns.notion_page_id = sp.notion_page_id
        LEFT JOIN progress_by_user p ON p.user_id = u.id
        LEFT JOIN usage_by_user au ON au.user_id = u.id
        LEFT JOIN active_days_by_user ad ON ad.user_id = u.id
        CROSS JOIN lesson_total lt
        WHERE u.id IN (SELECT id FROM eligible_students)
      )
      SELECT student_progress.*, COUNT(*) OVER()::integer AS total_count, (
        SELECT d.device_type
        FROM portal_device_days d
        WHERE d.user_id = student_progress.id
        ORDER BY d.last_used_at DESC, d.device_type
        LIMIT 1
      ) AS last_device_type
      FROM student_progress
      ${term ? 'WHERE name ILIKE $3 OR student_number ILIKE $3' : ''}
      ORDER BY completion_percentage DESC NULLS LAST, name ASC
      LIMIT $1 OFFSET $2
    `, params);
    return result.rows;
  }

  static async getAllUsersProgressSummary() {
    const result = await db.query(`
      WITH eligible_students AS (${ACTIVE_STUDENTS}), progress_by_user AS (
        SELECT
          up.user_id,
          COUNT(*) FILTER (
            WHERE up.completed = true
              AND COALESCE(c.is_special_content, false) = false
          )::integer AS completed_lessons,
          MAX(up.last_watched_at) AS last_activity
        FROM user_progress up
        JOIN lessons l ON l.id = up.lesson_id
        JOIN courses c ON c.id = l.course_id
        GROUP BY up.user_id
      ), lesson_total AS (
        SELECT COUNT(*)::integer AS total_lessons
        FROM lessons l
        JOIN courses c ON c.id = l.course_id
        WHERE COALESCE(c.is_special_content, false) = false
      ), active_day_totals AS (
        SELECT COUNT(*) FILTER (
          WHERE ad.activity_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date
        )::integer AS daily_active_students,
        COUNT(*)::integer AS monthly_active_student_days,
        COUNT(DISTINCT ad.user_id)::integer AS monthly_active_students
        FROM portal_active_days ad
        JOIN users active_user ON active_user.id = ad.user_id AND active_user.role = '生徒'
        JOIN eligible_students eligible ON eligible.id = ad.user_id
        WHERE ad.activity_date BETWEEN DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date
          AND (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date
      ), device_totals AS (
        SELECT JSONB_BUILD_OBJECT(
          'phone', COUNT(DISTINCT d.user_id) FILTER (WHERE d.device_type = 'phone'),
          'tablet', COUNT(DISTINCT d.user_id) FILTER (WHERE d.device_type = 'tablet'),
          'desktop', COUNT(DISTINCT d.user_id) FILTER (WHERE d.device_type = 'desktop'),
          'unknown', COUNT(DISTINCT d.user_id) FILTER (WHERE d.device_type = 'unknown')
        ) AS device_users_30d
        FROM portal_device_days d
        JOIN eligible_students eligible ON eligible.id = d.user_id
        WHERE d.activity_date BETWEEN (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date - 29
          AND (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date
      ), usage_totals AS (
        SELECT
          COALESCE(SUM(aud.open_count) FILTER (
            WHERE aud.usage_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date
          ), 0)::integer AS daily_usage_count,
          COALESCE(SUM(aud.open_count), 0)::integer AS monthly_usage_count
        FROM app_usage_daily aud
        JOIN users usage_user ON usage_user.id = aud.user_id
        JOIN eligible_students eligible ON eligible.id = aud.user_id
        WHERE usage_user.role = '生徒'
          AND aud.usage_date >= DATE_TRUNC(
            'month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo'
          )::date
      )
      SELECT
        COUNT(*)::integer AS total_students,
        COALESCE(MAX(ut.daily_usage_count), 0)::integer AS daily_usage_count,
        COALESCE(MAX(ut.monthly_usage_count), 0)::integer AS monthly_usage_count,
        COALESCE(MAX(adt.daily_active_students), 0)::integer AS daily_active_students,
        COALESCE(MAX(adt.monthly_active_student_days), 0)::integer AS monthly_active_student_days,
        COALESCE(MAX(adt.monthly_active_students), 0)::integer AS monthly_active_students,
        (SELECT device_users_30d FROM device_totals) AS device_users_30d,
        COUNT(*) FILTER (WHERE u.last_login IS NOT NULL)::integer AS portal_users,
        COALESCE(ROUND(
          COUNT(*) FILTER (WHERE u.last_login IS NOT NULL)::numeric /
          NULLIF(COUNT(*), 0) * 100, 1
        ), 0) AS portal_adoption_rate,
        COUNT(*) FILTER (
          WHERE COALESCE(ns.status, sp.status) = 'アクティブ'
        )::integer AS contract_active_students,
        COUNT(*) FILTER (WHERE p.last_activity IS NULL)::integer AS not_started_students,
        COUNT(*) FILTER (
          WHERE p.last_activity >= CURRENT_TIMESTAMP - INTERVAL '3 days'
        )::integer AS learning_active_students,
        COUNT(*) FILTER (
          WHERE p.last_activity < CURRENT_TIMESTAMP - INTERVAL '3 days'
            AND p.last_activity >= CURRENT_TIMESTAMP - INTERVAL '7 days'
        )::integer AS warning_students,
        COUNT(*) FILTER (
          WHERE p.last_activity < CURRENT_TIMESTAMP - INTERVAL '7 days'
        )::integer AS inactive_students,
        ROUND(
          AVG(
            COALESCE(p.completed_lessons, 0)::numeric /
            NULLIF(lt.total_lessons, 0) * 100
          ),
          2
        ) AS average_completion
      FROM users u
      LEFT JOIN student_profiles sp ON sp.user_id = u.id
      LEFT JOIN notion_students ns ON ns.notion_page_id = sp.notion_page_id
      LEFT JOIN progress_by_user p ON p.user_id = u.id
      CROSS JOIN lesson_total lt
      CROSS JOIN usage_totals ut
      CROSS JOIN active_day_totals adt
      WHERE u.id IN (SELECT id FROM eligible_students)
    `);
    return result.rows[0];
  }

  static async canAccessLesson(userId, lessonId) {
    const result = await db.query(`
      WITH current_lesson AS (
        SELECT l.id, l.course_id, l.order_index, c.sequential_unlock
        FROM lessons l
        JOIN courses c ON c.id = l.course_id
        WHERE l.id = $2
      )
      SELECT CASE
        WHEN current.sequential_unlock = false THEN true
        ELSE NOT EXISTS (
          SELECT 1 FROM lessons previous
          LEFT JOIN user_progress up ON up.user_id = $1 AND up.lesson_id = previous.id
          WHERE previous.course_id = current.course_id
            AND (previous.order_index < current.order_index
              OR (previous.order_index = current.order_index AND previous.id < current.id))
            AND (up.completed IS DISTINCT FROM true
              OR (EXISTS (
                SELECT 1 FROM quiz_questions qq WHERE qq.lesson_id = previous.id
              ) AND up.quiz_passed IS DISTINCT FROM true))
        )
      END AS can_access
      FROM current_lesson current
    `, [userId, lessonId]);

    return result.rows[0]?.can_access === true;
  }
}

module.exports = Progress;
