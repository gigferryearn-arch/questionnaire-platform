
const express = require("express");
const jwt = require("jsonwebtoken");
const db = require("../database/db");

const router = express.Router();

// Authenticate owner and administrators.
function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).json({
      message: "Authentication required."
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = db.prepare(`
      SELECT id, full_name, email, role, is_active, owner_id
      FROM users
      WHERE id = ?
    `).get(decoded.id);

    if (!user) {
      return res.status(401).json({
        message: "User account not found."
      });
    }

    if (user.is_active === 0) {
      return res.status(403).json({
        message: "Your account has been deactivated."
      });
    }

    if (!["owner", "admin"].includes(user.role)) {
      return res.status(403).json({
        message: "You do not have permission to access this resource."
      });
    }

    const workspaceOwnerId =
      user.role === "owner" ? user.id : user.owner_id;

    if (!workspaceOwnerId) {
      return res.status(403).json({
        message: "Your account is not connected to a workspace."
      });
    }

    const owner = db.prepare(`
      SELECT id
      FROM users
      WHERE id = ? AND role = 'owner'
    `).get(workspaceOwnerId);

    if (!owner) {
      return res.status(403).json({
        message: "The workspace owner account could not be found."
      });
    }

    req.user = user;
    req.workspaceOwnerId = workspaceOwnerId;

    next();

  } catch (error) {
    return res.status(403).json({
      message: "Invalid or expired login session."
    });
  }
}

// GET questionnaires and their response totals.
router.get("/questionnaires", authenticateToken, (req, res) => {
  try {
    const questionnaires = db.prepare(`
      SELECT
        q.id,
        q.title,
        q.description,
        q.status,
        q.created_at,
        COUNT(r.id) AS response_count
      FROM questionnaires q
      LEFT JOIN responses r
        ON r.questionnaire_id = q.id
      WHERE q.owner_id = ?
      GROUP BY q.id
      ORDER BY q.created_at DESC
    `).all(req.workspaceOwnerId);

    res.json({
      questionnaires
    });

  } catch (error) {
    console.error("Load response questionnaires error:", error);

    res.status(500).json({
      message: "Could not load questionnaires."
    });
  }
});

// GET all responses belonging to one questionnaire.
router.get("/questionnaires/:id", authenticateToken, (req, res) => {
  try {
    const questionnaireId = Number(req.params.id);

    if (!Number.isInteger(questionnaireId) || questionnaireId < 1) {
      return res.status(400).json({
        message: "Invalid questionnaire ID."
      });
    }

    const questionnaire = db.prepare(`
      SELECT id, title, description, status
      FROM questionnaires
      WHERE id = ? AND owner_id = ?
    `).get(questionnaireId, req.workspaceOwnerId);

    if (!questionnaire) {
      return res.status(404).json({
        message: "Questionnaire not found."
      });
    }

    const responses = db.prepare(`
      SELECT
        id,
        participant_name,
        participant_email,
        submitted_at
      FROM responses
      WHERE questionnaire_id = ?
      ORDER BY submitted_at DESC, id DESC
    `).all(questionnaireId);

    const getAnswers = db.prepare(`
      SELECT
        a.question_id,
        a.answer_text,
        q.question_text,
        q.question_type,
        q.position
      FROM answers a
      INNER JOIN questions q
        ON q.id = a.question_id
      WHERE a.response_id = ?
        AND q.questionnaire_id = ?
      ORDER BY q.position ASC
    `);

    const detailedResponses = responses.map(response => ({
      ...response,
      answers: getAnswers.all(response.id, questionnaireId)
    }));

    res.json({
      questionnaire,
      totalResponses: detailedResponses.length,
      responses: detailedResponses
    });

  } catch (error) {
    console.error("Load questionnaire responses error:", error);

    res.status(500).json({
      message: "Could not load questionnaire responses."
    });
  }
});

module.exports = router;
