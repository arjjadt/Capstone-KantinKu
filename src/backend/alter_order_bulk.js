const mysql = require('mysql2/promise');
require('dotenv').config();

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

    const columns = [
      'ADD COLUMN buyer_hidden BOOLEAN NOT NULL DEFAULT FALSE',
      'ADD COLUMN seller_hidden BOOLEAN NOT NULL DEFAULT FALSE'
    ];

    for (const col of columns) {
      try {
        await db.query(`ALTER TABLE ORDER_SPLITS ${col}`);
        console.log('Added:', col);
      } catch (e) {
        if (e.code === 'ER_DUP_FIELDNAME') console.log('Already exists:', col);
        else throw e;
      }
    }

    console.log('Migration completed successfully.');
    process.exit(0);
  } catch (e) {
    console.error(e);
    process.exit(1);
  } finally {
    if (db) await db.end();
  }
})();
