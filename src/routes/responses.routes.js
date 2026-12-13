
const express = require("express");
const jwt = require("jsonwebtoken");
const pool = require("../database/postgres");

const router = express.Router();

// ========================================
// AUTHENTICATION
// ========================================

async function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).json({
      message: "Authentication required."
    });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(500).json({
      message: "Authentication is not configured."
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const result = await pool.query(
      `SELECT id, full_name, email, role, is_active, owner_id
       FROM users
       WHERE id = $1`,
      [decoded.id]
    );

    const user = result.rows[0];

    if (!user) {
      return res.status(401).json({
        message: "User account not found."
      });
    }

    if (Number(user.is_active) === 0) {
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

    const owner = await pool.query(
      `SELECT id
       FROM users
       WHERE id = $1 AND role = 'owner'`,
      [workspaceOwnerId]
    );

    if (owner.rows.length === 0) {
      return res.status(403).json({
        message: "The workspace owner account could not be found."
      });
    }

    req.user = {
      ...user,
      id: Number(user.id),
      owner_id: user.owner_id === null
        ? null
        : Number(user.owner_id)
    };

    req.workspaceOwnerId = Number(workspaceOwnerId);

    next();

  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      return res.status(403).json({
        message: "Invalid or expired login session."
      });
    }

    console.error("Response authentication error:", error);

    return res.status(500).json({
      message: "Authentication failed."
    });
  }
}

// ========================================
// GET QUESTIONNAIRES AND RESPONSE TOTALS
// ========================================

router.get("/questionnaires", authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        q.id,
        q.title,
        q.description,
        q.status,
        q.created_at,
        COUNT(r.id) AS response_count
      FROM questionnaires q
      LEFT JOIN responses r
        ON r.questionnaire_id = q.id
      WHERE q.owner_id = $1
      GROUP BY q.id
      ORDER BY q.created_at DESC`,
      [req.workspaceOwnerId]
    );

    const questionnaires = result.rows.map(questionnaire => ({
      ...questionnaire,
      id: Number(questionnaire.id),
      response_count: Number(questionnaire.response_count)
    }));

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

// ========================================
// GET ALL RESPONSES FOR ONE QUESTIONNAIRE
// ========================================

router.get(
  "/questionnaires/:id",
  authenticateToken,
  async (req, res) => {
    try {
      const questionnaireId = Number(req.params.id);

      if (!Number.isInteger(questionnaireId) || questionnaireId < 1) {
        return res.status(400).json({
          message: "Invalid questionnaire ID."
        });
      }

      const questionnaireResult = await pool.query(
        `SELECT id, title, description, status
         FROM questionnaires
         WHERE id = $1 AND owner_id = $2`,
        [
          questionnaireId,
          req.workspaceOwnerId
        ]
      );

      const questionnaire = questionnaireResult.rows[0];

      if (!questionnaire) {
        return res.status(404).json({
          message: "Questionnaire not found."
        });
      }

      questionnaire.id = Number(questionnaire.id);

      const responsesResult = await pool.query(
        `SELECT
          id,
          participant_name,
          participant_email,
          submitted_at
         FROM responses
         WHERE questionnaire_id = $1
         ORDER BY submitted_at DESC, id DESC`,
        [questionnaireId]
      );

      const responses = responsesResult.rows.map(response => ({
        ...response,
        id: Number(response.id)
      }));

      let detailedResponses = [];

      if (responses.length > 0) {
        const answersResult = await pool.query(
          `SELECT
            a.response_id,
            a.question_id,
            a.answer_text,
            q.question_text,
            q.question_type,
            q.position
           FROM answers a
           INNER JOIN questions q
             ON q.id = a.question_id
           INNER JOIN responses r
             ON r.id = a.response_id
           WHERE r.questionnaire_id = $1
             AND q.questionnaire_id = $1
           ORDER BY q.position ASC`,
          [questionnaireId]
        );

        const answersByResponse = new Map();

        for (const answer of answersResult.rows) {
          const responseId = Number(answer.response_id);

          if (!answersByResponse.has(responseId)) {
            answersByResponse.set(responseId, []);
          }

          answersByResponse.get(responseId).push({
            question_id: Number(answer.question_id),
            answer_text: answer.answer_text,
            question_text: answer.question_text,
            question_type: answer.question_type,
            position: answer.position
          });
        }

        detailedResponses = responses.map(response => ({
          ...response,
          answers: answersByResponse.get(response.id) || []
        }));

      } else {
        detailedResponses = [];
      }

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
  }
);

module.exports = router;
