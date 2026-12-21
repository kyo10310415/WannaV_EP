const db = require('../config/database');
const bcrypt = require('bcrypt');

class User {
  // loginId ベースで作成（メール形式でなければ内部用emailを生成）
  static async create(email, password, name, role = '生徒', queryable = db) {
    const hashedPassword = await bcrypt.hash(password, 10);
    // email フィールドが username として渡されることを考慮
    // email に @ が含まれない場合はユーザー名として扱い、email を自動生成
    const isUsername = !email.includes('@');
    const actualEmail    = isUsername ? `${email}@wannav.local` : email;
    const actualUsername = email;

    const result = await queryable.query(
      `INSERT INTO users (email, password, name, username, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, email, name, username, role, created_at`,
      [actualEmail, hashedPassword, name, actualUsername, role]
    );
    return result.rows[0];
  }

  static async findByEmail(email) {
    const result = await db.query('SELECT * FROM users WHERE email = $1', [email]);
    return result.rows[0];
  }

  // username でログイン検索
  static async findByUsername(username) {
    const result = await db.query(
      'SELECT * FROM users WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($1)',
      [username]
    );
    return result.rows[0];
  }

  static async findById(id) {
    const result = await db.query(
      `SELECT id, email, name, username, role, created_at, last_login, password_changed_at, staff_password_reset_nonce
       FROM users WHERE id = $1`,
      [id]
    );
    return result.rows[0];
  }

  static async getAll(scope = 'all') {
    const whereByScope = {
      all: '',
      staff: `WHERE role <> '生徒'`,
      students: `WHERE role = '生徒'`,
    };
    if (!(scope in whereByScope)) throw new Error('Invalid user scope');
    const result = await db.query(
      `SELECT id, email, name, username, role, created_at, last_login, password_changed_at
       FROM users ${whereByScope[scope]} ORDER BY created_at DESC`
    );
    return result.rows;
  }

  static async getPage(scope = 'all', { limit = 50, offset = 0, search, includeRecoveryEmail = false } = {}) {
    const scopeConditions = {
      all: null,
      staff: `role <> '生徒'`,
      students: `role = '生徒'`,
    };
    if (!(scope in scopeConditions)) throw new Error('Invalid user scope');
    const conditions = [];
    const params = [];
    if (scopeConditions[scope]) conditions.push(scopeConditions[scope]);
    const term = typeof search === 'string' ? search.trim().slice(0,200) : '';
    if (term) {
      params.push(`%${term.replace(/[\\%_]/g, '\\$&')}%`);
      const placeholder = `$${params.length}`;
      const studentMatch = scope === 'students' ? ` OR EXISTS (
        SELECT 1 FROM student_profiles sp JOIN notion_students ns ON ns.notion_page_id = sp.notion_page_id
        WHERE sp.user_id = users.id AND (ns.student_number ILIKE ${placeholder} OR ns.student_name ILIKE ${placeholder})
      )` : '';
      conditions.push(`(name ILIKE ${placeholder} OR username ILIKE ${placeholder} OR email ILIKE ${placeholder}${studentMatch})`);
    }
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const safeOffset = Math.max(0, Number(offset) || 0);
    params.push(safeLimit, safeOffset);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await db.query(
      `SELECT id, email, name, username, role, created_at, last_login, password_changed_at,
              ${scope === 'students' ? `COALESCE((
                SELECT CASE WHEN re.verified_at IS NOT NULL THEN 'verified' ELSE 'pending' END
                FROM user_recovery_emails re WHERE re.user_id = users.id
              ), 'unregistered') AS recovery_email_status,` : ''}
              ${scope === 'students' && includeRecoveryEmail === true ? `(
                SELECT re.email FROM user_recovery_emails re WHERE re.user_id = users.id
              ) AS recovery_email,` : ''}
              COUNT(*) OVER()::integer AS total_count
       FROM users ${where}
       ORDER BY created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const total = result.rows[0]?.total_count || 0;
    return {
      users: result.rows.map(({ total_count, ...user }) => user),
      pagination: {
        limit: safeLimit,
        offset: safeOffset,
        total,
        hasMore: safeOffset + result.rows.length < total,
      },
    };
  }

  static async updateLastLogin(id) {
    await db.query(`
      UPDATE users SET
        student_journey_auto_guide = student_journey_auto_guide OR (
          role = '生徒' AND last_login IS NULL
            AND NOT EXISTS (SELECT 1 FROM user_progress WHERE user_id = $1)
        ),
        last_login = CURRENT_TIMESTAMP
      WHERE id = $1
    `, [id]);
  }

  static async updateRole(id, role) {
    const result = await db.query(
      'UPDATE users SET role = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING id, email, name, username, role',
      [role, id]
    );
    return result.rows[0];
  }

  static async updateLoginId(id, loginId, queryable = db) {
    const result = await queryable.query(
      `UPDATE users
       SET username = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND role = '生徒'
       RETURNING id, email, name, username, role`,
      [loginId, id]
    );
    return result.rows[0] || null;
  }

  static async delete(id) {
    await db.query('DELETE FROM users WHERE id = $1', [id]);
  }

  static async verifyPassword(password, hashedPassword) {
    return await bcrypt.compare(password, hashedPassword);
  }

  static async resetPassword(id, newPassword, expectedNonce = undefined) {
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    const result=await db.query(
      `UPDATE users
       SET password = $1, password_changed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2${expectedNonce === undefined ? '' : ' AND staff_password_reset_nonce IS NOT DISTINCT FROM $3::uuid'} RETURNING id`,
      expectedNonce === undefined ? [hashedPassword, id] : [hashedPassword, id, expectedNonce]
    );
    return result.rows[0] || null;
  }
  static async resetStaffToInitialPassword(id) {
    return this.resetToInitialPassword(id,'staff');
  }
  static async resetStudentToInitialPassword(id) {
    return this.resetToInitialPassword(id,'students');
  }
  static async resetToInitialPassword(id,scope) {
    if (!['staff','students'].includes(scope)) throw new Error('Invalid reset scope');
    const hashedPassword=await bcrypt.hash('1111',10);
    const nonce=require('node:crypto').randomUUID();
    const result=await db.query(`UPDATE users SET password=$1,password_changed_at=NULL,
      staff_password_reset_nonce=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$3 AND ${scope==='students' ? "role='生徒'" : "role<>'生徒'"} RETURNING id`,[hashedPassword,nonce,id]);
    return result.rows[0] || null;
  }

  // 初回パスワード変更済みかどうか
  static async hasChangedPassword(id) {
    const result = await db.query(
      'SELECT password_changed_at FROM users WHERE id = $1',
      [id]
    );
    return result.rows[0]?.password_changed_at != null;
  }

  static async getUsersWithoutProgressForDays(days = 3) {
    const result = await db.query(`
      SELECT DISTINCT u.id, u.email, u.name, u.username, MAX(up.last_watched_at) as last_activity
      FROM users u
      LEFT JOIN user_progress up ON u.id = up.user_id
      WHERE u.role = '生徒'
      GROUP BY u.id, u.email, u.name, u.username
      HAVING MAX(up.last_watched_at) < NOW() - INTERVAL '${days} days'
         OR MAX(up.last_watched_at) IS NULL
    `);
    return result.rows;
  }
}

module.exports = User;
