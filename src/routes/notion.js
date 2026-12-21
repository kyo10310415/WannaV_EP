const express = require('express');
const router = express.Router();
const { auth, checkRole } = require('../middleware/auth');
const NotionStudent = require('../models/NotionStudent');
const { syncNotionStudents, fetchDatabaseProperties } = require('../utils/notionSync');

// Onboarding only: central updates remain the regular source of truth.
router.post('/provision-accounts',auth,checkRole('管理者','セールス'),async(req,res)=>{
  if(!require('../config/centralDatabase').enabled()) return res.status(409).json({error:'中央管理DB連携が有効な場合に使用してください。通常はNotion同期をご利用ください。'});
  try {
    const result=await require('../services/notionAccountProvision').provision();
    res.json({...result,success:true,message:`新規アカウント ${result.accountsCreated} 件作成・${result.accountsLinked} 件連携・${result.accountsSkipped} 件スキップしました（初期PW: 1111）。既存の生徒情報は更新していません。`});
  } catch (_) {
    console.error('Notion account provisioning failed');
    res.status(503).json({error:'Notionからのアカウント作成に失敗しました。NOTION_TOKEN・NOTION_DATABASE_ID・共有権限をご確認ください。'});
  }
});

/**
 * GET /api/notion/students
 * 対象6プランの生徒一覧を返す（DBキャッシュから）
 */
router.get('/students', auth, checkRole('管理者', 'クルー', 'セールス'), async (req, res) => {
  try {
    const students = await NotionStudent.getAll();
    const lastSynced = await NotionStudent.getLastSyncedAt();
    res.json({ students, lastSynced });
  } catch (error) {
    console.error('Get notion students error:', error);
    res.status(500).json({ error: '生徒データの取得に失敗しました' });
  }
});

/**
 * POST /api/notion/sync
 * 手動で Notion から最新データを同期する（管理者のみ）
 */
router.post('/sync', auth, checkRole('管理者', 'セールス'), async (req, res) => {
  try {
    const central = require('../config/centralDatabase').enabled();
    const result = await (central ? require('../services/centralStudentSync').synchronize() : syncNotionStudents());
    res.json({
      success: true,
      message: `${result.synced} 件を同期し、アカウントを ${result.accountsCreated} 件作成、${result.accountsLinked} 件連携しました。`
        + (result.heldStudents ? ` 重複する ${result.heldStudents} 件は更新を保留しました。` : '')
        + (result.missingAccounts ? ` 未作成・未連携が ${result.missingAccounts} 件残っています。` : ''),
      missingAccounts: result.missingAccounts,
      heldStudents: result.heldStudents || 0,
      synced: result.synced,
      accountsCreated: result.accountsCreated,
      accountsLinked: result.accountsLinked,
      accountsSkipped: result.accountsSkipped,
      timestamp: result.timestamp
    });
  } catch (error) {
    if (require('../config/centralDatabase').enabled()) {
      const safe=require('../utils/centralSyncError').classify(error,'manual_sync');
      return res.status(503).json({error:safe.message,code:safe.code,stage:safe.stage});
    }
    console.error('Notion sync error:', error);
    if (error.message.includes('NOTION_TOKEN') || error.message.includes('DATABASE_ID')) {
      return res.status(503).json({
        error: 'Notion の設定が不完全です。NOTION_TOKEN と NOTION_DATABASE_ID を確認してください。',
        detail: error.message
      });
    }
    res.status(500).json({ error: 'Notion 同期に失敗しました', detail: error.message });
  }
});

/**
 * GET /api/notion/debug-props
 * Notion DB のプロパティ名・型・選択肢を返す（プロパティ名確認用デバッグ API）
 * 管理者のみアクセス可
 */
router.get('/debug-props', auth, checkRole('管理者'), async (req, res) => {
  try {
    const result = await fetchDatabaseProperties();
    res.json({
      dbTitle: result.dbTitle,
      schema: result.schema,
      sampleValues: result.sampleValues,
      hint: '上記 name がプロパティ名です。notionSync.js の PROP オブジェクトと一致させてください。'
    });
  } catch (error) {
    console.error('Debug props error:', error);
    const detail = error.response
      ? `Notion API ${error.response.status}: ${JSON.stringify(error.response.data)}`
      : error.message;
    res.status(500).json({ error: 'プロパティ取得に失敗しました', detail });
  }
});

/**
 * GET /api/notion/debug-raw
 * DBキャッシュの raw_data から実際のプロパティキー名を返す（同期済みデータから確認）
 * 管理者のみアクセス可
 */
router.get('/debug-raw', auth, checkRole('管理者'), async (req, res) => {
  try {
    const db = require('../config/database');
    const result = await db.query(
      'SELECT raw_data FROM notion_students LIMIT 1'
    );

    if (result.rows.length === 0) {
      return res.json({ message: 'DBにデータがありません。まず同期を実行してください。' });
    }

    const raw = result.rows[0].raw_data;
    const props = raw?.properties || {};

    // プロパティ名と型、値を整理して返す
    const propList = Object.entries(props).map(([key, val]) => {
      // 値のプレビューを生成
      let preview = null;
      try {
        if (val.type === 'title')       preview = val.title?.map(t => t.plain_text).join('');
        else if (val.type === 'rich_text') preview = val.rich_text?.map(t => t.plain_text).join('');
        else if (val.type === 'select')    preview = val.select?.name;
        else if (val.type === 'multi_select') preview = val.multi_select?.map(s => s.name).join(', ');
        else if (val.type === 'date')      preview = val.date?.start;
        else if (val.type === 'number')    preview = String(val.number ?? '');
        else if (val.type === 'url')       preview = val.url;
        else if (val.type === 'email')     preview = val.email;
        else if (val.type === 'formula')   preview = val.formula?.string ?? String(val.formula?.number ?? '');
      } catch(e) { preview = '(parse error)'; }

      return { name: key, type: val.type, preview: preview || '(空)' };
    });

    res.json({
      message: '以下が実際の Notion プロパティ名です。notionSync.js の PROP オブジェクトと照合してください。',
      properties: propList
    });
  } catch (error) {
    console.error('Debug raw error:', error);
    res.status(500).json({ error: 'raw_data の取得に失敗しました', detail: error.message });
  }
});

module.exports = router;
