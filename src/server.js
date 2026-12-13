
const express = require("express");
const cors = require("cors");
const path = require("path");

require("dotenv").config();

const db = require("./database/db");

const authRoutes = require("./routes/auth.routes");
const dashboardRoutes = require("./routes/dashboard.routes");
const questionnaireRoutes = require("./routes/questionnaires.routes");
const responsesRoutes = require("./routes/responses.routes");

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve frontend files.
app.use(express.static(path.join(__dirname, "../public")));

// Main page.
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "../public/login.html"));
});

// Public questionnaire page.
app.get("/form/:token", (req, res) => {
  res.sendFile(path.join(__dirname, "../public/form.html"));
});

// Server health check.
app.get("/api/health", (req, res) => {
  res.json({
    status: "success",
    message: "Questionnaire platform server is running."
  });
});

// Database health check.
app.get("/api/database", (req, res) => {
  try {
    const tables = db.prepare(`
      SELECT name
      FROM sqlite_master
      WHERE type = 'table'
      ORDER BY name
    `).all();

    res.json({
      status: "success",
      message: "Database connected successfully.",
      tables: tables.map(table => table.name)
    });
  } catch (error) {
    console.error("Database check error:", error);

    res.status(500).json({
      status: "error",
      message: "Database connection failed."
    });
  }
});

// API routes.
app.use("/api/auth", authRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/questionnaires", questionnaireRoutes);
app.use("/api/responses", responsesRoutes);

// Handle unknown API routes.
app.use("/api", (req, res) => {
  res.status(404).json({
    message: "API route not found."
  });
});

// Start server.
const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`Questionnaire platform running at http://localhost:${PORT}`);
});
