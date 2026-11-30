import fs from 'fs';
import path from 'path';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import type {
  Invoice,
  Product,
  Customer,
  PackerLog,
  AppSettings,
  FacebookPage
} from './types.ts';

const SQLITE_DB_PATH = path.join(process.cwd(), 'server', 'pos.db');

let SQL: SqlJsStatic | null = null;
let dbInstance: Database | null = null;

export async function getSqliteDb(): Promise<Database> {
  if (dbInstance) return dbInstance;

  if (!SQL) {
    SQL = await initSqlJs();
  }

  if (fs.existsSync(SQLITE_DB_PATH)) {
    try {
      const fileBuffer = fs.readFileSync(SQLITE_DB_PATH);
      dbInstance = new SQL.Database(fileBuffer);
      console.log(`[SQLite] Loaded existing database from ${SQLITE_DB_PATH} (${fileBuffer.length} bytes)`);
    } catch (err) {
      console.error('[SQLite] Failed to load existing pos.db, creating fresh DB:', err);
      dbInstance = new SQL.Database();
    }
  } else {
    dbInstance = new SQL.Database();
    console.log(`[SQLite] Initialized new SQLite database in memory`);
  }

  initTables(dbInstance);
  return dbInstance;
}

function initTables(db: Database) {
  const tables = [
    `CREATE TABLE IF NOT EXISTS live_sessions (
      live_id TEXT PRIMARY KEY,
      title TEXT,
      live_date TEXT,
      created_at TEXT,
      total_baskets INTEGER DEFAULT 0,
      total_revenue REAL DEFAULT 0,
      status TEXT DEFAULT 'ACTIVE'
    );`,
    `CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY,
      code TEXT,
      name TEXT,
      stock_qty INTEGER DEFAULT 0,
      price REAL DEFAULT 0,
      cost_price REAL DEFAULT 0,
      image_file TEXT,
      live_id TEXT
    );`,
    `CREATE TABLE IF NOT EXISTS invoices (
      invoice_id INTEGER PRIMARY KEY,
      basket_no INTEGER,
      live_id TEXT,
      created_at TEXT,
      created_date TEXT,
      facebook_user_id TEXT,
      facebook_name TEXT,
      phone_number TEXT,
      address TEXT,
      location_zone TEXT,
      location_label TEXT,
      total_amount REAL DEFAULT 0,
      shipping_fee REAL DEFAULT 2.0,
      is_free_ship INTEGER DEFAULT 0,
      status TEXT DEFAULT 'Pending',
      packing_stage TEXT DEFAULT 'UNPICKED',
      staged_by TEXT,
      staged_at TEXT,
      verified_by TEXT,
      verified_at TEXT,
      paid_by TEXT,
      paid_at TEXT,
      msg_status TEXT DEFAULT 'UNSENT',
      comments_json TEXT,
      unmatched_comments_json TEXT,
      items_json TEXT,
      last_comment_id TEXT,
      comment_ids_json TEXT
    );`,
    `CREATE TABLE IF NOT EXISTS invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER,
      product_id INTEGER,
      product_code TEXT,
      product_name TEXT,
      quantity INTEGER,
      price REAL,
      is_packed INTEGER DEFAULT 0,
      item_comment TEXT,
      image_file TEXT,
      FOREIGN KEY(invoice_id) REFERENCES invoices(invoice_id)
    );`,
    `CREATE TABLE IF NOT EXISTS customers (
      customer_id INTEGER PRIMARY KEY AUTOINCREMENT,
      facebook_user_id TEXT,
      facebook_name TEXT,
      phone_number TEXT,
      address TEXT,
      is_vip INTEGER DEFAULT 0,
      is_blacklist INTEGER DEFAULT 0
    );`,
    `CREATE TABLE IF NOT EXISTS packer_logs (
      log_id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER,
      packer_name TEXT,
      items_count INTEGER,
      duration_seconds INTEGER,
      packed_at TEXT,
      facebook_name TEXT,
      total_amount REAL
    );`,
    `CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );`,
    `CREATE TABLE IF NOT EXISTS raw_comments (
      comment_id TEXT PRIMARY KEY,
      live_id TEXT,
      invoice_id INTEGER,
      facebook_user_id TEXT,
      facebook_name TEXT,
      comment_text TEXT,
      created_at TEXT,
      picture_url TEXT,
      is_matched INTEGER DEFAULT 0
    );`,
    `CREATE TABLE IF NOT EXISTS messenger_slips (
      id TEXT PRIMARY KEY,
      source TEXT,
      sender_id TEXT,
      sender_name TEXT,
      sender_avatar_url TEXT,
      slip_url TEXT,
      received_at TEXT,
      extracted_json TEXT,
      status TEXT,
      is_approved INTEGER DEFAULT 0,
      confidence REAL DEFAULT 100,
      matched_invoice_json TEXT,
      candidates_json TEXT,
      duplicate_warning_json TEXT,
      fraud_warning_json TEXT,
      amount_mismatch_json TEXT
    );`
  ];

  for (const sql of tables) {
    try {
      db.run(sql);
    } catch (err) {
      console.warn('[SQLite] Table creation warning:', err);
    }
  }

  // Schema migrations for legacy/existing tables
  const ensureColumns = (tableName: string, requiredColumns: [string, string][]) => {
    try {
      const tableInfo = db.exec(`PRAGMA table_info(${tableName});`);
      if (tableInfo.length > 0 && tableInfo[0].values) {
        const existingCols = new Set(tableInfo[0].values.map((row: any) => String(row[1]).toLowerCase()));
        for (const [colName, colType] of requiredColumns) {
          if (!existingCols.has(colName.toLowerCase())) {
            try {
              db.run(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colType};`);
              console.log(`[SQLite Migration] Added column ${colName} (${colType}) to ${tableName}`);
            } catch (addErr) {
              console.warn(`[SQLite Migration] Failed to add column ${colName} to ${tableName}:`, addErr);
            }
          }
        }
      }
    } catch (migErr) {
      console.warn(`[SQLite Migration] Error inspecting columns for ${tableName}:`, migErr);
    }
  };

  ensureColumns('invoice_items', [
    ['image_file', 'TEXT'],
    ['item_comment', 'TEXT'],
    ['is_packed', 'INTEGER DEFAULT 0'],
    ['product_name', 'TEXT'],
    ['product_code', 'TEXT'],
    ['product_id', 'INTEGER'],
    ['quantity', 'INTEGER DEFAULT 1'],
    ['price', 'REAL DEFAULT 0']
  ]);

  ensureColumns('invoices', [
    ['basket_no', 'INTEGER'],
    ['shipping_fee', 'REAL DEFAULT 2.0'],
    ['is_free_ship', 'INTEGER DEFAULT 0'],
    ['location_zone', 'TEXT'],
    ['location_label', 'TEXT'],
    ['comments_json', 'TEXT'],
    ['unmatched_comments_json', 'TEXT'],
    ['items_json', 'TEXT'],
    ['last_comment_id', 'TEXT'],
    ['comment_ids_json', 'TEXT'],
    ['msg_status', "TEXT DEFAULT 'UNSENT'"],
    ['staged_by', 'TEXT'],
    ['staged_at', 'TEXT'],
    ['verified_by', 'TEXT'],
    ['verified_at', 'TEXT'],
    ['paid_by', 'TEXT'],
    ['paid_at', 'TEXT']
  ]);

  ensureColumns('products', [
    ['cost_price', 'REAL DEFAULT 0'],
    ['image_file', 'TEXT'],
    ['live_id', 'TEXT']
  ]);

  ensureColumns('customers', [
    ['location_zone', 'TEXT'],
    ['location_label', 'TEXT'],
    ['is_zone_locked', 'INTEGER DEFAULT 0'],
    ['notes', 'TEXT'],
    ['tags', 'TEXT'],
    ['picture_url', 'TEXT'],
    ['last_interaction_at', 'TEXT'],
    ['last_remarketed_at', 'TEXT']
  ]);

  // Migration: Drop UNIQUE constraint on products.code if it exists from older schema
  try {
    const prodTableInfo = db.exec("SELECT sql FROM sqlite_master WHERE tbl_name = 'products' AND type = 'table';");
    if (prodTableInfo.length > 0 && prodTableInfo[0].values && prodTableInfo[0].values[0]) {
      const sql = String(prodTableInfo[0].values[0][0] || '');
      if (sql.includes('code TEXT UNIQUE') || sql.toUpperCase().includes('UNIQUE (CODE)') || sql.toUpperCase().includes('UNIQUE(CODE)')) {
        console.log('[SQLite Migration] Removing legacy UNIQUE constraint on products.code to support per-live session catalogs...');
        db.run(`
          CREATE TABLE products_new (
            id INTEGER PRIMARY KEY,
            code TEXT,
            name TEXT,
            stock_qty INTEGER DEFAULT 0,
            price REAL DEFAULT 0,
            cost_price REAL DEFAULT 0,
            image_file TEXT,
            live_id TEXT
          );
          INSERT INTO products_new (id, code, name, stock_qty, price, cost_price, image_file, live_id)
            SELECT id, code, name, stock_qty, price, cost_price, image_file, live_id FROM products;
          DROP TABLE products;
          ALTER TABLE products_new RENAME TO products;
        `);
        console.log('[SQLite Migration] Successfully removed UNIQUE constraint on products.code.');
      }
    }
  } catch (migProdErr) {
    console.warn('[SQLite Migration] Warning while migrating products table:', migProdErr);
  }

  // Ensure index on live_id and code
  try {
    db.run('CREATE INDEX IF NOT EXISTS idx_products_live_code ON products(live_id, code);');
  } catch {}

  ensureColumns('customers', [
    ['is_vip', 'INTEGER DEFAULT 0'],
    ['is_blacklist', 'INTEGER DEFAULT 0']
  ]);

  // Ensure safe indexes after columns exist
  const safeIndexes = [
    'CREATE INDEX IF NOT EXISTS idx_invoices_live_id ON invoices(live_id);',
    'CREATE INDEX IF NOT EXISTS idx_invoices_created_date ON invoices(created_date);',
    'CREATE INDEX IF NOT EXISTS idx_invoices_basket_no ON invoices(basket_no);',
    'CREATE INDEX IF NOT EXISTS idx_invoices_last_comment_id ON invoices(last_comment_id);',
    'CREATE INDEX IF NOT EXISTS idx_raw_comments_live_id ON raw_comments(live_id);',
    'CREATE INDEX IF NOT EXISTS idx_raw_comments_customer ON raw_comments(facebook_user_id, facebook_name);'
  ];
  for (const idxSql of safeIndexes) {
    try {
      db.run(idxSql);
    } catch {}
  }
}

let isPersisting = false;
let pendingPersistData: Parameters<typeof persistToSqlite>[0] | null = null;

/**
 * Saves all in-memory entities into SQLite tables and writes binary pos.db to disk.
 * Uses a serial lock and ROLLBACK error handling to avoid "cannot start a transaction within a transaction".
 */
export async function persistToSqlite(data: {
  activeLiveId: string;
  settings: AppSettings;
  products: Product[];
  invoices: Invoice[];
  customers: Customer[];
  packerLogs: PackerLog[];
  activeFacebookPage: FacebookPage | null;
  connectedFacebookPages?: FacebookPage[];
  fbUserAccessToken?: string;
  rawComments?: any[];
  messengerSlips?: any[];
}) {
  if (isPersisting) {
    pendingPersistData = data;
    return;
  }

  isPersisting = true;

  try {
    const db = await getSqliteDb();

    // Rollback any dangling transaction if previous attempt failed unexpectedly
    try {
      db.run('ROLLBACK;');
    } catch {
      // Ignore if no transaction was active
    }

    db.run('BEGIN TRANSACTION;');

    try {
      // 1. Settings & Meta
      db.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);', ['active_live_id', data.activeLiveId]);
      db.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);', ['settings', JSON.stringify(data.settings)]);
      if (data.activeFacebookPage) {
        db.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);', ['active_facebook_page', JSON.stringify(data.activeFacebookPage)]);
      }
      if (data.connectedFacebookPages && Array.isArray(data.connectedFacebookPages)) {
        db.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);', ['connected_facebook_pages', JSON.stringify(data.connectedFacebookPages)]);
      }
      if (data.fbUserAccessToken !== undefined) {
        db.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);', ['fb_user_access_token', data.fbUserAccessToken || '']);
      }

      // 2. Products
      db.run('DELETE FROM products;');
      const stmtProd = db.prepare('INSERT OR REPLACE INTO products (id, code, name, stock_qty, price, cost_price, image_file, live_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?);');
      let currentMaxId = 0;
      for (const p of data.products) {
        if (p.id && p.id > currentMaxId) currentMaxId = p.id;
      }
      for (const p of data.products) {
        const prodId = p.id || ++currentMaxId;
        stmtProd.run([prodId, p.code, p.name, p.stock_qty, p.price, p.cost_price || 0, p.image_file || '', p.live_id || data.activeLiveId || '']);
      }
      stmtProd.free();

      // 3. Customers
      db.run('DELETE FROM customers;');
      const stmtCust = db.prepare('INSERT OR REPLACE INTO customers (customer_id, facebook_user_id, facebook_name, phone_number, address, location_zone, location_label, is_zone_locked, is_vip, is_blacklist, notes, tags, picture_url, last_interaction_at, last_remarketed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);');
      let maxCustId = 0;
      for (const c of data.customers) {
        if (c.customer_id && c.customer_id > maxCustId) maxCustId = c.customer_id;
      }
      const seenCustIds = new Set<number>();
      for (const c of data.customers) {
        let custId = Number(c.customer_id) || ++maxCustId;
        if (seenCustIds.has(custId)) {
          custId = ++maxCustId;
          c.customer_id = custId;
        }
        seenCustIds.add(custId);
        stmtCust.run([
          custId,
          String(c.facebook_user_id || ''),
          String(c.facebook_name || 'អតិថិជន Facebook'),
          String(c.phone_number || ''),
          String(c.address || ''),
          c.location_zone || 'PROVINCE',
          c.location_label || (c.location_zone === 'PP' ? '🏙️ ភ្នំពេញ' : '🏞️ តាមខេត្ត'),
          c.is_zone_locked ? 1 : 0,
          c.is_vip ? 1 : 0,
          c.is_blacklist ? 1 : 0,
          String(c.notes || ''),
          c.tags ? JSON.stringify(c.tags) : '[]',
          String(c.picture_url || ''),
          String(c.last_interaction_at || ''),
          String(c.last_remarketed_at || '')
        ]);
      }
      stmtCust.free();

      // 4. Packer Logs
      db.run('DELETE FROM packer_logs;');
      const stmtLog = db.prepare('INSERT OR REPLACE INTO packer_logs (log_id, invoice_id, packer_name, items_count, duration_seconds, packed_at, facebook_name, total_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?);');
      let maxLogId = 0;
      for (const l of data.packerLogs) {
        if (l.log_id && l.log_id > maxLogId) maxLogId = l.log_id;
      }
      const seenLogIds = new Set<number>();
      for (const l of data.packerLogs) {
        let logId = Number(l.log_id) || ++maxLogId;
        if (seenLogIds.has(logId)) {
          logId = ++maxLogId;
          l.log_id = logId;
        }
        seenLogIds.add(logId);
        stmtLog.run([
          logId,
          Number(l.invoice_id || 0),
          String(l.packer_name || 'បុគ្គលិក'),
          Number(l.items_count || 0),
          Number(l.duration_seconds || 0),
          String(l.packed_at || new Date().toISOString()),
          String(l.facebook_name || ''),
          Number(l.total_amount || 0)
        ]);
      }
      stmtLog.free();

      // 5. Invoices & Items
      db.run('DELETE FROM invoice_items;');
      db.run('DELETE FROM invoices;');

      const stmtInv = db.prepare(`
        INSERT OR REPLACE INTO invoices (
          invoice_id, basket_no, live_id, created_at, created_date,
          facebook_user_id, facebook_name, phone_number, address,
          location_zone, location_label, total_amount, shipping_fee,
          is_free_ship, status, packing_stage, staged_by, staged_at,
          verified_by, verified_at, paid_by, paid_at, msg_status,
          comments_json, unmatched_comments_json, items_json,
          last_comment_id, comment_ids_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
      `);

      const stmtItem = db.prepare(`
        INSERT INTO invoice_items (
          invoice_id, product_id, product_code, product_name, quantity, price, is_packed, item_comment, image_file
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
      `);

      // Group live sessions statistics
      const liveStats = new Map<string, { totalBaskets: number; totalRevenue: number; date: string }>();

      for (const inv of data.invoices) {
        const rawDate = inv.created_at || new Date().toISOString();
        const dateOnly = rawDate.includes('T') ? rawDate.split('T')[0] : rawDate.split(' ')[0];

        // Update stats
        const liveKey = inv.live_id || 'DEFAULT_LIVE';
        const stat = liveStats.get(liveKey) || { totalBaskets: 0, totalRevenue: 0, date: dateOnly };
        stat.totalBaskets += 1;
        stat.totalRevenue += Number(inv.total_amount || 0);
        liveStats.set(liveKey, stat);

        stmtInv.run([
          inv.invoice_id,
          inv.basket_no || inv.invoice_id,
          inv.live_id || 'LIVE_DEFAULT',
          rawDate,
          dateOnly,
          inv.facebook_user_id || '',
          inv.facebook_name || 'អតិថិជន Live',
          inv.phone_number || '',
          inv.address || '',
          inv.location_zone === 'PP' ? 'PP' : 'PROVINCE',
          inv.location_zone === 'PP' ? (inv.location_label || '🏙️ ភ្នំពេញ') : (inv.location_label || '🏞️ តាមខេត្ត'),
          inv.total_amount || 0,
          inv.shipping_fee || 2.0,
          inv.is_free_ship ? 1 : 0,
          inv.status || 'Pending',
          inv.packing_stage || 'UNPICKED',
          inv.staged_by || null,
          inv.staged_at || null,
          inv.verified_by || null,
          inv.verified_at || null,
          inv.paid_by || null,
          inv.paid_at || null,
          inv.msg_status || 'UNSENT',
          JSON.stringify(inv.comments || []),
          JSON.stringify(inv.unmatched_comments || []),
          JSON.stringify(inv.items || []),
          inv.last_comment_id || '',
          JSON.stringify(inv.comment_ids || (inv.last_comment_id ? [inv.last_comment_id] : []))
        ]);

        if (inv.items && Array.isArray(inv.items)) {
          for (const it of inv.items) {
            stmtItem.run([
              inv.invoice_id,
              it.product_id || 0,
              it.product_code || '',
              it.product_name || '',
              it.quantity || 1,
              it.price || 0,
              it.is_packed ? 1 : 0,
              it.item_comment || '',
              it.image_file || ''
            ]);
          }
        }
      }
      stmtInv.free();
      stmtItem.free();

      // 6. Raw Comments (keep latest 1500 in SQLite to prevent event-loop blocking)
      if (data.rawComments && Array.isArray(data.rawComments) && data.rawComments.length > 0) {
        db.run('DELETE FROM raw_comments;');
        const stmtRaw = db.prepare('INSERT OR REPLACE INTO raw_comments (comment_id, live_id, invoice_id, facebook_user_id, facebook_name, comment_text, created_at, picture_url, is_matched) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);');
        const recentComments = data.rawComments.slice(-1500);
        for (const rc of recentComments) {
          if (rc && rc.comment_id) {
            stmtRaw.run([
              String(rc.comment_id),
              String(rc.live_id || ''),
              rc.invoice_id ? Number(rc.invoice_id) : null,
              String(rc.facebook_user_id || ''),
              String(rc.facebook_name || ''),
              String(rc.comment_text || ''),
              String(rc.created_at || ''),
              String(rc.picture_url || ''),
              rc.is_matched ? 1 : 0
            ]);
          }
        }
        stmtRaw.free();
      }

      // 7. Messenger Slips
      if (data.messengerSlips && Array.isArray(data.messengerSlips) && data.messengerSlips.length > 0) {
        db.run('DELETE FROM messenger_slips;');
        const stmtSlip = db.prepare('INSERT OR REPLACE INTO messenger_slips (id, source, sender_id, sender_name, sender_avatar_url, slip_url, received_at, extracted_json, status, is_approved, confidence, matched_invoice_json, candidates_json, duplicate_warning_json, fraud_warning_json, amount_mismatch_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);');
        for (const s of data.messengerSlips) {
          if (s && s.id) {
            stmtSlip.run([
              String(s.id),
              String(s.source || 'MESSENGER'),
              String(s.sender_id || ''),
              String(s.sender_name || ''),
              String(s.sender_avatar_url || ''),
              String(s.slip_url || ''),
              String(s.received_at || ''),
              JSON.stringify(s.extracted || {}),
              String(s.status || 'MATCHED'),
              s.is_approved ? 1 : 0,
              Number(s.confidence || 100),
              s.matched_invoice ? JSON.stringify(s.matched_invoice) : null,
              s.candidates ? JSON.stringify(s.candidates) : null,
              s.duplicate_warning ? JSON.stringify(s.duplicate_warning) : null,
              s.fraud_warning ? JSON.stringify(s.fraud_warning) : null,
              s.amount_mismatch ? JSON.stringify(s.amount_mismatch) : null
            ]);
          }
        }
        stmtSlip.free();
      }

      // 8. Live sessions
      db.run('DELETE FROM live_sessions;');
      const stmtLive = db.prepare('INSERT OR REPLACE INTO live_sessions (live_id, title, live_date, created_at, total_baskets, total_revenue) VALUES (?, ?, ?, ?, ?, ?);');
      for (const [liveId, stat] of liveStats.entries()) {
        stmtLive.run([
          liveId,
          `Live Sales (${stat.date})`,
          stat.date,
          new Date().toISOString(),
          stat.totalBaskets,
          Number(stat.totalRevenue.toFixed(2))
        ]);
      }
      stmtLive.free();

      db.run('COMMIT;');

      // Export binary SQLite database to server/pos.db asynchronously
      const binaryArray = db.export();
      const buffer = Buffer.from(binaryArray);
      await fs.promises.writeFile(SQLITE_DB_PATH, buffer);
    } catch (txErr) {
      try {
        db.run('ROLLBACK;');
      } catch {
        // Ignore rollback errors
      }
      throw txErr;
    }
  } catch (err) {
    console.error('[SQLite] Error persisting data to SQLite pos.db:', err);
  } finally {
    isPersisting = false;
    if (pendingPersistData) {
      const nextData = pendingPersistData;
      pendingPersistData = null;
      // Schedule next queued persist with 3s debounce to protect CPU
      setTimeout(() => {
        persistToSqlite(nextData);
      }, 3000);
    }
  }
}

export interface ParsedSqliteData {
  activeLiveId?: string;
  settings?: Partial<AppSettings>;
  products?: Product[];
  invoices?: Invoice[];
  customers?: Customer[];
  packerLogs?: PackerLog[];
  activeFacebookPage?: FacebookPage;
  connectedFacebookPages?: FacebookPage[];
  fbUserAccessToken?: string;
  rawComments?: any[];
  messengerSlips?: any[];
}

function extractDataFromSqliteDb(db: Database): ParsedSqliteData {
  const result: ParsedSqliteData = {};

    // 1. Settings
    const settingsRows = db.exec('SELECT key, value FROM app_settings;');
    if (settingsRows.length > 0 && settingsRows[0].values) {
      for (const row of settingsRows[0].values) {
        const key = String(row[0]);
        const val = String(row[1]);
        if (key === 'active_live_id') result.activeLiveId = val;
        if (key === 'settings') {
          try { result.settings = JSON.parse(val); } catch {}
        }
        if (key === 'active_facebook_page') {
          try { result.activeFacebookPage = JSON.parse(val); } catch {}
        }
        if (key === 'connected_facebook_pages') {
          try { result.connectedFacebookPages = JSON.parse(val); } catch {}
        }
        if (key === 'fb_user_access_token') {
          result.fbUserAccessToken = val;
        }
      }
    }

    // 2. Products
    const prodRows = db.exec('SELECT id, code, name, stock_qty, price, cost_price, image_file, live_id FROM products ORDER BY id ASC;');
    if (prodRows.length > 0 && prodRows[0].values) {
      result.products = prodRows[0].values.map((r: any) => ({
        id: Number(r[0]),
        code: String(r[1]),
        name: String(r[2]),
        stock_qty: Number(r[3]),
        price: Number(r[4]),
        cost_price: Number(r[5] || 0),
        image_file: String(r[6] || ''),
        live_id: String(r[7] || '').trim() || (result.activeLiveId || '1626350178950100')
      }));
    }

    // 3. Customers
    const custRows = db.exec('SELECT customer_id, facebook_user_id, facebook_name, phone_number, address, location_zone, location_label, is_zone_locked, is_vip, is_blacklist, notes, tags, picture_url, last_interaction_at, last_remarketed_at FROM customers ORDER BY customer_id ASC;');
    if (custRows.length > 0 && custRows[0].values) {
      result.customers = custRows[0].values.map((r: any) => {
        let parsedTags: string[] = [];
        try {
          if (r[11]) parsedTags = JSON.parse(r[11]);
        } catch {}
        return {
          customer_id: Number(r[0]),
          facebook_user_id: String(r[1]),
          facebook_name: String(r[2]),
          phone_number: String(r[3] || ''),
          address: String(r[4] || ''),
          location_zone: r[5] === 'PP' ? 'PP' : 'PROVINCE',
          location_label: r[6] || (r[5] === 'PP' ? '🏙️ ភ្នំពេញ' : '🏞️ តាមខេត្ត'),
          is_zone_locked: Boolean(r[7]),
          is_vip: Boolean(r[8]),
          is_blacklist: Boolean(r[9]),
          notes: String(r[10] || ''),
          tags: parsedTags,
          picture_url: String(r[12] || ''),
          last_interaction_at: String(r[13] || ''),
          last_remarketed_at: String(r[14] || '')
        };
      });
    }

    // 4. Invoices
    const invRows = db.exec('SELECT * FROM invoices ORDER BY invoice_id ASC;');
    if (invRows.length > 0 && invRows[0].values) {
      const cols = invRows[0].columns;
      result.invoices = invRows[0].values.map((r: any) => {
        const rowObj: any = {};
        cols.forEach((col, idx) => {
          rowObj[col] = r[idx];
        });

        let items = [];
        let comments = [];
        let unmatched = [];
        let commentIds: string[] = [];

        try { items = JSON.parse(rowObj.items_json || '[]'); } catch {}
        try { comments = JSON.parse(rowObj.comments_json || '[]'); } catch {}
        try { unmatched = JSON.parse(rowObj.unmatched_comments_json || '[]'); } catch {}
        try { commentIds = JSON.parse(rowObj.comment_ids_json || '[]'); } catch {}

        const lastCommentId = rowObj.last_comment_id ? String(rowObj.last_comment_id).trim() : undefined;
        if (lastCommentId && !commentIds.includes(lastCommentId)) {
          commentIds.unshift(lastCommentId);
        }

        return {
          invoice_id: Number(rowObj.invoice_id),
          basket_no: Number(rowObj.basket_no || rowObj.invoice_id),
          live_id: String(rowObj.live_id || ''),
          created_at: String(rowObj.created_at || ''),
          facebook_user_id: String(rowObj.facebook_user_id || ''),
          facebook_name: String(rowObj.facebook_name || ''),
          phone_number: String(rowObj.phone_number || ''),
          address: String(rowObj.address || ''),
          location_zone: rowObj.location_zone === 'PP' ? 'PP' : 'PROVINCE',
          location_label: rowObj.location_zone === 'PP' ? (rowObj.location_label || '🏙️ ភ្នំពេញ') : (rowObj.location_label || '🏞️ តាមខេត្ត'),
          total_amount: Number(rowObj.total_amount || 0),
          shipping_fee: Number(rowObj.shipping_fee || 2.0),
          is_free_ship: Boolean(rowObj.is_free_ship),
          status: rowObj.status || 'Pending',
          packing_stage: rowObj.packing_stage || 'UNPICKED',
          staged_by: rowObj.staged_by || undefined,
          staged_at: rowObj.staged_at || undefined,
          verified_by: rowObj.verified_by || undefined,
          verified_at: rowObj.verified_at || undefined,
          paid_by: rowObj.paid_by || undefined,
          paid_at: rowObj.paid_at || undefined,
          msg_status: rowObj.msg_status || 'UNSENT',
          last_comment_id: lastCommentId || undefined,
          comment_ids: commentIds.length > 0 ? commentIds : (lastCommentId ? [lastCommentId] : undefined),
          comments,
          unmatched_comments: unmatched,
          items
        };
      });
    }

    // 5. Packer logs
    const logRows = db.exec('SELECT log_id, invoice_id, packer_name, items_count, duration_seconds, packed_at, facebook_name, total_amount FROM packer_logs ORDER BY log_id DESC;');
    if (logRows.length > 0 && logRows[0].values) {
      result.packerLogs = logRows[0].values.map((r: any) => ({
        log_id: Number(r[0]),
        invoice_id: Number(r[1]),
        packer_name: String(r[2]),
        items_count: Number(r[3]),
        duration_seconds: Number(r[4]),
        packed_at: String(r[5]),
        facebook_name: String(r[6]),
        total_amount: Number(r[7])
      }));
    }

    // 6. Raw Comments
    // 6. Raw Comments
    try {
      const rawRows = db.exec('SELECT comment_id, live_id, invoice_id, facebook_user_id, facebook_name, comment_text, created_at, picture_url, is_matched FROM raw_comments ORDER BY created_at ASC;');
      if (rawRows.length > 0 && rawRows[0].values) {
        result.rawComments = rawRows[0].values.map((r: any) => ({
          comment_id: String(r[0]),
          live_id: String(r[1] || ''),
          invoice_id: r[2] !== null && r[2] !== undefined ? Number(r[2]) : undefined,
          facebook_user_id: String(r[3] || ''),
          facebook_name: String(r[4] || ''),
          comment_text: String(r[5] || ''),
          created_at: String(r[6] || ''),
          picture_url: String(r[7] || ''),
          is_matched: Boolean(r[8])
        }));
      }
    } catch {}

    // 7. Messenger Slips
    try {
      const slipRows = db.exec('SELECT id, source, sender_id, sender_name, sender_avatar_url, slip_url, received_at, extracted_json, status, is_approved, confidence, matched_invoice_json, candidates_json, duplicate_warning_json, fraud_warning_json, amount_mismatch_json FROM messenger_slips ORDER BY received_at DESC;');
      if (slipRows.length > 0 && slipRows[0].values) {
        result.messengerSlips = slipRows[0].values.map((r: any) => {
          let extracted = {};
          let matched_invoice = undefined;
          let candidates = undefined;
          let duplicate_warning = undefined;
          let fraud_warning = undefined;
          let amount_mismatch = undefined;

          try { if (r[7]) extracted = JSON.parse(r[7]); } catch {}
          try { if (r[11]) matched_invoice = JSON.parse(r[11]); } catch {}
          try { if (r[12]) candidates = JSON.parse(r[12]); } catch {}
          try { if (r[13]) duplicate_warning = JSON.parse(r[13]); } catch {}
          try { if (r[14]) fraud_warning = JSON.parse(r[14]); } catch {}
          try { if (r[15]) amount_mismatch = JSON.parse(r[15]); } catch {}

          return {
            id: String(r[0]),
            source: String(r[1] || 'MESSENGER'),
            sender_id: String(r[2] || ''),
            sender_name: String(r[3] || ''),
            sender_avatar_url: String(r[4] || ''),
            slip_url: String(r[5] || ''),
            received_at: String(r[6] || ''),
            extracted,
            status: String(r[8] || 'MATCHED'),
            is_approved: Boolean(r[9]),
            confidence: Number(r[10] || 100),
            matched_invoice,
            candidates,
            duplicate_warning,
            fraud_warning,
            amount_mismatch
          };
        });
      }
    } catch {}

  return result;
}

/**
 * Loads all data from SQLite pos.db if available.
 */
export async function loadFromSqlite(): Promise<ParsedSqliteData | null> {
  if (!fs.existsSync(SQLITE_DB_PATH)) {
    return null;
  }

  try {
    const db = await getSqliteDb();
    return extractDataFromSqliteDb(db);
  } catch (err) {
    console.error('[SQLite] Error reading from pos.db:', err);
    return null;
  }
}

const SQLITE_MAGIC_HEADER = 'SQLite format 3\0';
const MAX_RESTORE_BYTES = 25 * 1024 * 1024;

/**
 * Validates an uploaded SQLite .db binary, migrates schema safely, replaces live pos.db,
 * and returns parsed entities for atomic in-memory & JSON ledger synchronization.
 */
export async function restoreFromSqliteBuffer(buffer: Buffer): Promise<ParsedSqliteData> {
  if (!Buffer.isBuffer(buffer) || buffer.length < 100) {
    throw new Error('ឯកសារ .db តូចពេក ឬទទេ (Invalid SQLite file)');
  }
  if (buffer.length > MAX_RESTORE_BYTES) {
    throw new Error('ឯកសារ .db មានទំហំធំពេក (អតិបរមា 25MB)');
  }

  const header = buffer.subarray(0, 16).toString('utf8');
  if (header !== SQLITE_MAGIC_HEADER) {
    throw new Error('ឯកសារនេះមិនមែនជា SQLite 3 database (.db) ត្រឹមត្រូវទេ');
  }

  if (!SQL) {
    SQL = await initSqlJs();
  }

  let tempDb: Database | null = null;
  try {
    tempDb = new SQL.Database(new Uint8Array(buffer));
    const tablesRes = tempDb.exec("SELECT name FROM sqlite_master WHERE type='table';");
    const tableNames = new Set(
      (tablesRes[0]?.values || []).map((r: any) => String(r[0]).toLowerCase())
    );
    const hasCoreTable = ['invoices', 'products', 'customers', 'app_settings'].some(t => tableNames.has(t));
    if (!hasCoreTable) {
      throw new Error('ឯកសារ .db នេះមិនមែនជា Database របស់ប្រព័ន្ធ POS នេះទេ');
    }

    initTables(tempDb);
    const parsed = extractDataFromSqliteDb(tempDb);

    // Wait briefly if a background persist is finishing and cancel any queued stale persist
    pendingPersistData = null;
    const waitStart = Date.now();
    while (isPersisting && Date.now() - waitStart < 5000) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    pendingPersistData = null;

    const exported = Buffer.from(tempDb.export());
    await fs.promises.writeFile(SQLITE_DB_PATH, exported);

    const prevDb = dbInstance;
    dbInstance = tempDb;
    tempDb = null;
    if (prevDb) {
      try {
        prevDb.close();
      } catch {}
    }

    console.log(`[SQLite Restore] Restored pos.db (${exported.length} bytes): ${parsed.invoices?.length || 0} invoices, ${parsed.products?.length || 0} products`);
    return parsed;
  } catch (err) {
    if (tempDb) {
      try {
        tempDb.close();
      } catch {}
    }
    throw err;
  }
}

/**
 * Returns raw pos.db buffer for 1-Click Backup.
 */
export function getSqliteDatabaseBuffer(): Buffer | null {
  if (fs.existsSync(SQLITE_DB_PATH)) {
    return fs.readFileSync(SQLITE_DB_PATH);
  }
  return null;
}
