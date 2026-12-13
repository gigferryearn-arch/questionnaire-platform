
require("dotenv").config();

const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const { Pool } = require("pg");

const sqlitePath = path.join(__dirname, "questionnaire.sqlite");
const schemaPath = path.join(__dirname, "postgres-schema.sql");

const tables = [
  "users",
  "questionnaires",
  "questions",
  "responses",
  "answers"
];

async function migrate() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured.");
  }

  if (!fs.existsSync(sqlitePath)) {
    throw new Error("The local SQLite database was not found.");
  }

  if (!fs.existsSync(schemaPath)) {
    throw new Error("The PostgreSQL schema file was not found.");
  }

  const sqlite = new Database(sqlitePath, {
    readonly: true
  });

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
      rejectUnauthorized: false
    },
    connectionTimeoutMillis: 10000
  });

  let client;

  try {
    client = await pool.connect();

    console.log("Connected to PostgreSQL.");

    // Create the destination tables if they do not exist.
    const schema = fs.readFileSync(schemaPath, "utf8");
    await client.query(schema);

    // Refuse to import if any destination table already contains data.
    for (const table of tables) {
      const result = await client.query(
        `SELECT COUNT(*)::int AS total FROM "${table}"`
      );

      if (result.rows[0].total > 0) {
        throw new Error(
          `Migration stopped: PostgreSQL table "${table}" already contains data. No records were imported.`
        );
      }
    }

    await client.query("BEGIN");

    let totalRecords = 0;

    for (const table of tables) {
      const sourceColumns = sqlite
        .prepare(`PRAGMA table_info("${table}")`)
        .all()
        .map(column => column.name);

      const destinationResult = await client.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = $1
         ORDER BY ordinal_position`,
        [table]
      );

      const destinationColumns = destinationResult.rows.map(
        column => column.column_name
      );

      const columns = sourceColumns.filter(column =>
        destinationColumns.includes(column)
      );

      if (!columns.includes("id")) {
        throw new Error(`The "${table}" table is missing its ID column.`);
      }

      const records = sqlite
        .prepare(`SELECT * FROM "${table}" ORDER BY id ASC`)
        .all();

      for (const record of records) {
        const values = columns.map(column => record[column]);
        const placeholders = columns.map(
          (_, index) => `$${index + 1}`
        );

        const columnList = columns
          .map(column => `"${column}"`)
          .join(", ");

        await client.query(
          `INSERT INTO "${table}" (${columnList})
           VALUES (${placeholders.join(", ")})`,
          values
        );
      }

      totalRecords += records.length;

      console.log(`${table}: ${records.length} records copied.`);
    }

    // Synchronize generated ID sequences with the imported IDs.
    for (const table of tables) {
      await client.query(
        `SELECT setval(
          pg_get_serial_sequence('"${table}"', 'id'),
          COALESCE((SELECT MAX(id) FROM "${table}"), 1),
          EXISTS (SELECT 1 FROM "${table}")
        )`
      );
    }

    await client.query("COMMIT");

    console.log("--------------------------------");
    console.log("Migration completed successfully.");
    console.log(`Total records copied: ${totalRecords}`);
    console.log("--------------------------------");

  } catch (error) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    console.error("Migration failed:", error.message);
    process.exitCode = 1;

  } finally {
    if (client) client.release();

    await pool.end();
    sqlite.close();
  }
}

migrate();
