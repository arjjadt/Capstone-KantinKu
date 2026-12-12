const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { randomUUID: uuidv4 } = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

async function ensureColumn(connection, dbName, tableName, columnName, columnDef) {
  const [cols] = await connection.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [dbName, tableName, columnName]
  );
  if (cols.length === 0) {
    console.log(`Adding column ${tableName}.${columnName}...`);
    await connection.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`);
  }
}

async function ensureIndex(connection, dbName, tableName, indexName, alterSql) {
  const [indexes] = await connection.query(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [dbName, tableName, indexName]
  );
  if (indexes.length === 0) {
    console.log(`Adding index ${indexName} on ${tableName}...`);
    await connection.query(alterSql);
  }
}

async function ensureForeignKey(connection, dbName, tableName, constraintName, alterSql) {
  const [constraints] = await connection.query(
    `SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = ?`,
    [dbName, tableName, constraintName]
  );
  if (constraints.length === 0) {
    console.log(`Adding constraint ${constraintName} on ${tableName}...`);
    await connection.query(alterSql);
  }
}

async function runMigration() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    port: process.env.DB_PORT || 3306,
    multipleStatements: true
  });

  try {
    const dbName = process.env.DB_NAME || 'kantinku';
    
    console.log(`Creating database ${dbName} if not exists...`);
    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
    await connection.query(`USE \`${dbName}\``);

    console.log('Reading schema.sql...');
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');

    console.log('Executing schema.sql...');
    // Execute schema ignoring errors if indexes already exist
    const statements = schemaSql.split(';').map(s => s.trim()).filter(s => s.length > 0);
    
    for (let statement of statements) {
      try {
        await connection.query(statement);
      } catch (err) {
        // Ignore duplicate index errors
        if (err.code !== 'ER_DUP_KEYNAME') {
          throw err;
        }
      }
    }

    // Idempotent schema upgrades for existing databases
    await ensureColumn(connection, dbName, 'APPLICATIONS', 'prospective_sellers', 'TEXT NULL AFTER document_url');
    await ensureColumn(connection, dbName, 'PAYMENTS', 'proof_url', 'VARCHAR(255) NULL AFTER amount');
    await ensureColumn(connection, dbName, 'PAYMENTS', 'proof_uploaded_at', 'TIMESTAMP NULL AFTER proof_url');
    await ensureColumn(connection, dbName, 'PAYMENTS', 'verified_by', 'CHAR(36) NULL AFTER proof_uploaded_at');
    await ensureColumn(connection, dbName, 'PAYMENTS', 'rejection_reason', 'TEXT NULL AFTER verified_by');
    await ensureColumn(connection, dbName, 'PAYMENTS', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at');
    await ensureIndex(connection, dbName, 'PAYMENTS', 'uq_payments_order', 'ALTER TABLE PAYMENTS ADD CONSTRAINT uq_payments_order UNIQUE (order_id)');
    await ensureIndex(connection, dbName, 'PAYMENTS', 'idx_payments_status', 'CREATE INDEX idx_payments_status ON PAYMENTS(status)');
    await ensureIndex(connection, dbName, 'REVOKED_TOKENS', 'idx_revoked_tokens_expires', 'CREATE INDEX idx_revoked_tokens_expires ON REVOKED_TOKENS(expires_at)');
    await ensureForeignKey(
      connection,
      dbName,
      'PAYMENTS',
      'fk_payments_verified_by',
      'ALTER TABLE PAYMENTS ADD CONSTRAINT fk_payments_verified_by FOREIGN KEY (verified_by) REFERENCES ADMINS(user_id) ON DELETE SET NULL'
    );

    // Backfill paid PAYMENTS records for legacy completed orders (e.g. seeded orders prior to QRIS migration)
    const [legacyCompleted] = await connection.query(
      `SELECT o.id, o.total_price, COALESCE(o.updated_at, o.created_at) AS paid_time
       FROM ORDERS o
       LEFT JOIN PAYMENTS p ON o.id = p.order_id
       WHERE o.status = 'completed' AND p.id IS NULL`
    );
    for (const order of legacyCompleted) {
      await connection.query(
        `INSERT INTO PAYMENTS (id, order_id, method, status, amount, paid_at)
         VALUES (?, ?, 'qris', 'paid', ?, ?)`,
        [uuidv4(), order.id, order.total_price, order.paid_time]
      );
    }
    if (legacyCompleted.length > 0) {
      console.log(`Backfilled ${legacyCompleted.length} legacy completed order payment(s).`);
    }

    console.log('Seeding Admin account...');
    // Check if admin exists
    const [rows] = await connection.query('SELECT id FROM USERS WHERE username = ?', ['admin']);
    if (rows.length === 0) {
      const adminId = uuidv4();
      const passwordHash = await bcrypt.hash('password123', 10);
      await connection.query(
        `INSERT INTO USERS (id, username, full_name, email, password_hash, role) VALUES (?, ?, ?, ?, ?, ?)`,
        [adminId, 'admin', 'Administrator', 'admin@kantinku.com', passwordHash, 'admin']
      );
      await connection.query(
        `INSERT INTO ADMINS (user_id) VALUES (?)`,
        [adminId]
      );
      console.log('Admin account created! Username: admin, Password: password123');
    } else {
      console.log('Admin account already exists.');
    }

    console.log('Migration completed successfully!');
  } catch (error) {
    console.error('Migration failed:', error);
  } finally {
    await connection.end();
  }
}

runMigration();
