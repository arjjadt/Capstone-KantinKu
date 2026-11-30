const mysql = require('mysql2/promise');
require('dotenv').config();

// Verification expiry is measured from the moment the order becomes ready (ready_at).
(async () => {
  let db;
  try {
    db = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'kantinku',
      port: process.env.DB_PORT || 3306
    });

    try {
      await db.query('ALTER TABLE ORDER_SPLITS ADD COLUMN ready_at TIMESTAMP NULL');
      console.log('Added column: ready_at');
    } catch (e) {
      if (e.code === 'ER_DUP_FIELDNAME') console.log('Column already exists: ready_at');
      else throw e;
    }

    // Backfill existing ready orders so their expiry is measurable
    const [r] = await db.query(
      "UPDATE ORDER_SPLITS SET ready_at = updated_at WHERE status = 'ready' AND ready_at IS NULL"
    );
    console.log('Backfilled ready_at rows:', r.affectedRows);

    console.log('Migration completed successfully.');
    process.exit(0);
  } catch (e) {
    console.error(e);
    process.exit(1);
  } finally {
    if (db) await db.end();
  }
})();
