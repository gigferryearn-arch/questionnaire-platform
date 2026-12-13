
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

// Create database folder if it doesn't exist
const databaseFolder = __dirname;

const databasePath = path.join(
  databaseFolder,
  "questionnaire.sqlite"
);

// Connect to SQLite database
const db = new Database(databasePath);

// Enable foreign key relationships
db.pragma("foreign_keys = ON");

// Create database tables
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'owner',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS questionnaires (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (owner_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    questionnaire_id INTEGER NOT NULL,
    question_text TEXT NOT NULL,
    question_type TEXT NOT NULL,
    options TEXT,
    required INTEGER DEFAULT 1,
    position INTEGER NOT NULL,
    FOREIGN KEY (questionnaire_id)
      REFERENCES questionnaires(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS responses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    questionnaire_id INTEGER NOT NULL,
    participant_name TEXT,
    participant_email TEXT,
    submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (questionnaire_id)
      REFERENCES questionnaires(id)
  );

  CREATE TABLE IF NOT EXISTS answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    response_id INTEGER NOT NULL,
    question_id INTEGER NOT NULL,
    answer_text TEXT,
    FOREIGN KEY (response_id)
      REFERENCES responses(id) ON DELETE CASCADE,
    FOREIGN KEY (question_id)
      REFERENCES questions(id)
  );
`);

console.log("Database connected successfully.");

module.exports = db;
