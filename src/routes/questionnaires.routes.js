
const express = require("express");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const pool = require("../database/postgres");

const router = express.Router();

const allowedTypes = [
  "short_text",
  "long_text",
  "multiple_choice",
  "checkbox",
  "dropdown",
  "email",
  "number",
  "date",
  "rating"
];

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

    console.error("Questionnaire authentication error:", error);

    return res.status(500).json({
      message: "Authentication failed."
    });
  }
}

// ========================================
// HELPERS
// ========================================

function createPublicToken() {
  return crypto.randomBytes(18).toString("base64url");
}

function isValidGmail(email) {
  if (typeof email !== "string") {
    return false;
  }

  const value = email.trim();

  return value.length <= 254 &&
    /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@gmail\.com$/i.test(value) &&
    !value.includes("..") &&
    !value.startsWith(".") &&
    !value.endsWith(".") &&
    !value.includes(".@");
}

function parseOptions(options) {
  try {
    const parsed = options ? JSON.parse(options) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function isEmptyAnswer(value) {
  return value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0);
}

// ========================================
// CREATE QUESTIONNAIRE
// ========================================

router.post("/", authenticateToken, async (req, res) => {
  const client = await pool.connect();

  try {
    const { title, description, questions } = req.body;

    if (typeof title !== "string" || !title.trim()) {
      return res.status(400).json({
        message: "Questionnaire title is required."
      });
    }

    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({
        message: "Add at least one question."
      });
    }

    for (const question of questions) {
      if (
        !question ||
        typeof question.question_text !== "string" ||
        !question.question_text.trim() ||
        !allowedTypes.includes(question.question_type)
      ) {
        return res.status(400).json({
          message: "A question has missing text or an unsupported type."
        });
      }

      if (
        ["multiple_choice", "checkbox", "dropdown"].includes(
          question.question_type
        )
      ) {
        if (
          !Array.isArray(question.options) ||
          question.options.length === 0 ||
          question.options.some(
            option => typeof option !== "string" || !option.trim()
          )
        ) {
          return res.status(400).json({
            message: "Choice questions must have valid options."
          });
        }
      }
    }

    await client.query("BEGIN");

    const result = await client.query(
      `INSERT INTO questionnaires (
        owner_id,
        title,
        description,
        status
      )
      VALUES ($1, $2, $3, 'draft')
      RETURNING id`,
      [
        req.workspaceOwnerId,
        title.trim(),
        typeof description === "string" ? description.trim() : ""
      ]
    );

    const questionnaireId = Number(result.rows[0].id);

    for (let index = 0; index < questions.length; index++) {
      const question = questions[index];

      const options = Array.isArray(question.options)
        ? question.options.map(option => option.trim())
        : null;

      await client.query(
        `INSERT INTO questions (
          questionnaire_id,
          question_text,
          question_type,
          options,
          required,
          position
        )
        VALUES ($1, $2, $3, $4, 1, $5)`,
        [
          questionnaireId,
          question.question_text.trim(),
          question.question_type,
          options ? JSON.stringify(options) : null,
          index + 1
        ]
      );
    }

    await client.query("COMMIT");

    res.status(201).json({
      message: "Questionnaire created successfully.",
      questionnaireId
    });

  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});

    console.error("Create questionnaire error:", error);

    res.status(500).json({
      message: "Could not create questionnaire."
    });

  } finally {
    client.release();
  }
});

// ========================================
// LIST QUESTIONNAIRES
// ========================================

router.get("/", authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        q.id,
        q.title,
        q.description,
        q.status,
        q.public_token,
        q.created_at,
        q.published_at,
        COUNT(DISTINCT qu.id) AS question_count,
        COUNT(DISTINCT r.id) AS response_count
      FROM questionnaires q
      LEFT JOIN questions qu
        ON qu.questionnaire_id = q.id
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
      question_count: Number(questionnaire.question_count),
      response_count: Number(questionnaire.response_count)
    }));

    res.json({ questionnaires });

  } catch (error) {
    console.error("List questionnaires error:", error);

    res.status(500).json({
      message: "Could not load questionnaires."
    });
  }
});

// ========================================
// PUBLISH QUESTIONNAIRE
// ========================================

router.post("/:id/publish", authenticateToken, async (req, res) => {
  try {
    const questionnaireId = Number(req.params.id);

    if (!Number.isInteger(questionnaireId) || questionnaireId < 1) {
      return res.status(400).json({
        message: "Invalid questionnaire ID."
      });
    }

    const result = await pool.query(
      `SELECT id, public_token
       FROM questionnaires
       WHERE id = $1 AND owner_id = $2`,
      [questionnaireId, req.workspaceOwnerId]
    );

    const questionnaire = result.rows[0];

    if (!questionnaire) {
      return res.status(404).json({
        message: "Questionnaire not found."
      });
    }

    const countResult = await pool.query(
      `SELECT COUNT(*) AS total
       FROM questions
       WHERE questionnaire_id = $1`,
      [questionnaireId]
    );

    if (Number(countResult.rows[0].total) === 0) {
      return res.status(400).json({
        message: "Add at least one question before publishing."
      });
    }

    let publicToken = questionnaire.public_token;

    if (!publicToken) {
      publicToken = createPublicToken();

      await pool.query(
        `UPDATE questionnaires
         SET public_token = $1,
             status = 'published',
             published_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND owner_id = $3`,
        [
          publicToken,
          questionnaireId,
          req.workspaceOwnerId
        ]
      );

    } else {
      await pool.query(
        `UPDATE questionnaires
         SET status = 'published',
             published_at = COALESCE(published_at, CURRENT_TIMESTAMP)
         WHERE id = $1 AND owner_id = $2`,
        [
          questionnaireId,
          req.workspaceOwnerId
        ]
      );
    }

    res.json({
      message: "Questionnaire published successfully.",
      publicToken,
      publicPath: `/form/${publicToken}`
    });

  } catch (error) {
    console.error("Publish questionnaire error:", error);

    res.status(500).json({
      message: "Could not publish questionnaire."
    });
  }
});

// ========================================
// UNPUBLISH QUESTIONNAIRE
// ========================================

router.post("/:id/unpublish", authenticateToken, async (req, res) => {
  try {
    const questionnaireId = Number(req.params.id);

    if (!Number.isInteger(questionnaireId) || questionnaireId < 1) {
      return res.status(400).json({
        message: "Invalid questionnaire ID."
      });
    }

    const result = await pool.query(
      `UPDATE questionnaires
       SET status = 'draft'
       WHERE id = $1 AND owner_id = $2
       RETURNING id`,
      [
        questionnaireId,
        req.workspaceOwnerId
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "Questionnaire not found."
      });
    }

    res.json({
      message: "Questionnaire unpublished successfully."
    });

  } catch (error) {
    console.error("Unpublish questionnaire error:", error);

    res.status(500).json({
      message: "Could not unpublish questionnaire."
    });
  }
});

// ========================================
// GET PUBLIC QUESTIONNAIRE
// ========================================

router.get("/public/:token", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, title, description
       FROM questionnaires
       WHERE public_token = $1 AND status = 'published'`,
      [req.params.token]
    );

    const questionnaire = result.rows[0];

    if (!questionnaire) {
      return res.status(404).json({
        message: "This questionnaire is unavailable or unpublished."
      });
    }

    const questionResult = await pool.query(
      `SELECT
        id,
        question_text,
        question_type,
        options,
        position
       FROM questions
       WHERE questionnaire_id = $1
       ORDER BY position ASC`,
      [questionnaire.id]
    );

    const questions = questionResult.rows.map(question => ({
      ...question,
      id: Number(question.id),
      required: 1,
      options: parseOptions(question.options)
    }));

    res.json({
      questionnaire: {
        ...questionnaire,
        id: Number(questionnaire.id),
        questions
      }
    });

  } catch (error) {
    console.error("Get public questionnaire error:", error);

    res.status(500).json({
      message: "Could not load questionnaire."
    });
  }
});

// ========================================
// SUBMIT PUBLIC RESPONSE
// ========================================

router.post("/public/:token/responses", async (req, res) => {
  const client = await pool.connect();

  try {
    const questionnaireResult = await client.query(
      `SELECT id
       FROM questionnaires
       WHERE public_token = $1 AND status = 'published'`,
      [req.params.token]
    );

    const questionnaire = questionnaireResult.rows[0];

    if (!questionnaire) {
      return res.status(404).json({
        message: "This questionnaire is unavailable or unpublished."
      });
    }

    const {
      participant_name,
      participant_email,
      answers
    } = req.body;

    if (
      typeof participant_name !== "string" ||
      !participant_name.trim()
    ) {
      return res.status(400).json({
        message: "Your full name is required."
      });
    }

    const cleanName = participant_name.trim();

    if (cleanName.length > 120) {
      return res.status(400).json({
        message: "Your name must not exceed 120 characters."
      });
    }

    if (!isValidGmail(participant_email)) {
      return res.status(400).json({
        message: "A valid Gmail address ending in @gmail.com is required."
      });
    }

    const cleanEmail = participant_email.trim().toLowerCase();

    if (!Array.isArray(answers)) {
      return res.status(400).json({
        message: "Invalid response data."
      });
    }

    const questionResult = await client.query(
      `SELECT id, question_text, question_type, options
       FROM questions
       WHERE questionnaire_id = $1
       ORDER BY position ASC`,
      [questionnaire.id]
    );

    const questions = questionResult.rows;

    if (questions.length === 0) {
      return res.status(400).json({
        message: "This questionnaire has no questions."
      });
    }

    if (answers.length !== questions.length) {
      return res.status(400).json({
        message: "Please answer every question."
      });
    }

    const questionMap = new Map(
      questions.map(question => [Number(question.id), question])
    );

    const submittedIds = new Set();
    const validatedAnswers = [];

    for (const answer of answers) {
      if (!answer || answer.question_id === undefined) {
        return res.status(400).json({
          message: "An answer is missing its question ID."
        });
      }

      const questionId = Number(answer.question_id);
      const question = questionMap.get(questionId);

      if (!question || submittedIds.has(questionId)) {
        return res.status(400).json({
          message: "Invalid or duplicate question answer."
        });
      }

      submittedIds.add(questionId);

      const value = answer.answer;

      if (isEmptyAnswer(value)) {
        return res.status(400).json({
          message: `Please answer: ${question.question_text}`
        });
      }

      const options = parseOptions(question.options);

      if (
        question.question_type === "multiple_choice" ||
        question.question_type === "dropdown"
      ) {
        if (
          typeof value !== "string" ||
          !options.includes(value)
        ) {
          return res.status(400).json({
            message: `Please choose a valid option for: ${question.question_text}`
          });
        }
      }

      if (question.question_type === "checkbox") {
        if (
          !Array.isArray(value) ||
          value.length === 0 ||
          value.some(option =>
            typeof option !== "string" || !options.includes(option)
          ) ||
          new Set(value).size !== value.length
        ) {
          return res.status(400).json({
            message: `Please select at least one valid option for: ${question.question_text}`
          });
        }
      }

      if (
        ["short_text", "long_text", "email", "date"].includes(
          question.question_type
        ) &&
        typeof value !== "string"
      ) {
        return res.status(400).json({
          message: `Invalid answer for: ${question.question_text}`
        });
      }

      if (question.question_type === "email") {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
          return res.status(400).json({
            message: `Please enter a valid email for: ${question.question_text}`
          });
        }
      }

      if (question.question_type === "number") {
        if (
          (typeof value !== "number" && typeof value !== "string") ||
          String(value).trim() === "" ||
          !Number.isFinite(Number(value))
        ) {
          return res.status(400).json({
            message: `Please enter a valid number for: ${question.question_text}`
          });
        }
      }

      if (question.question_type === "rating") {
        if (
          !Number.isInteger(Number(value)) ||
          Number(value) < 1 ||
          Number(value) > 5
        ) {
          return res.status(400).json({
            message: `Please enter a rating between 1 and 5 for: ${question.question_text}`
          });
        }
      }

      if (question.question_type === "date") {
        const date = new Date(`${value}T00:00:00`);

        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
          Number.isNaN(date.getTime()) ||
          date.toISOString().slice(0, 10) !== value
        ) {
          return res.status(400).json({
            message: `Please enter a valid date for: ${question.question_text}`
          });
        }
      }

      const answerText = Array.isArray(value)
        ? value.join(", ")
        : String(value).trim();

      if (answerText.length > 10000) {
        return res.status(400).json({
          message: "An answer is too long."
        });
      }

      validatedAnswers.push({
        questionId,
        answerText
      });
    }

    if (submittedIds.size !== questions.length) {
      return res.status(400).json({
        message: "Please answer every question."
      });
    }

    // Save response and answers atomically.
    await client.query("BEGIN");

    const responseResult = await client.query(
      `INSERT INTO responses (
        questionnaire_id,
        participant_name,
        participant_email
      )
      VALUES ($1, $2, $3)
      RETURNING id`,
      [
        questionnaire.id,
        cleanName,
        cleanEmail
      ]
    );

    const responseId = Number(responseResult.rows[0].id);

    for (const answer of validatedAnswers) {
      await client.query(
        `INSERT INTO answers (
          response_id,
          question_id,
          answer_text
        )
        VALUES ($1, $2, $3)`,
        [
          responseId,
          answer.questionId,
          answer.answerText
        ]
      );
    }

    await client.query("COMMIT");

    res.status(201).json({
      message: "Your response has been submitted successfully.",
      responseId
    });

  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});

    console.error("Submit response error:", error);

    res.status(500).json({
      message: "Could not submit your response."
    });

  } finally {
    client.release();
  }
});

module.exports = router;
