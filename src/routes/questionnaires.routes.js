
const express = require("express");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const db = require("../database/db");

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

// Add publishing columns if they do not already exist.
function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();

  if (!columns.some(item => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn("questionnaires", "public_token", "TEXT");
ensureColumn("questionnaires", "published_at", "DATETIME");

db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_questionnaires_public_token
  ON questionnaires(public_token)
`);

// Authenticate owner and administrators.
// Both use the same owner's workspace.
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

// Generate a unique permanent public link token.
function createPublicToken() {
  return crypto.randomBytes(18).toString("base64url");
}

// Validate Gmail addresses.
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

// Safely read question options from the database.
function parseOptions(options) {
  try {
    const parsed = options ? JSON.parse(options) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Check whether an answer is empty.
function isEmptyAnswer(value) {
  return value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0);
}

// CREATE QUESTIONNAIRE
router.post("/", authenticateToken, (req, res) => {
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

    const createQuestionnaire = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO questionnaires (
          owner_id,
          title,
          description,
          status
        )
        VALUES (?, ?, ?, 'draft')
      `).run(
        req.workspaceOwnerId,
        title.trim(),
        typeof description === "string" ? description.trim() : ""
      );

      const questionnaireId = result.lastInsertRowid;

      const insertQuestion = db.prepare(`
        INSERT INTO questions (
          questionnaire_id,
          question_text,
          question_type,
          options,
          required,
          position
        )
        VALUES (?, ?, ?, ?, 1, ?)
      `);

      questions.forEach((question, index) => {
        const options = Array.isArray(question.options)
          ? question.options.map(option => option.trim())
          : null;

        insertQuestion.run(
          questionnaireId,
          question.question_text.trim(),
          question.question_type,
          options ? JSON.stringify(options) : null,
          index + 1
        );
      });

      return questionnaireId;
    });

    const questionnaireId = createQuestionnaire();

    res.status(201).json({
      message: "Questionnaire created successfully.",
      questionnaireId
    });

  } catch (error) {
    console.error("Create questionnaire error:", error);

    res.status(500).json({
      message: "Could not create questionnaire."
    });
  }
});

// LIST QUESTIONNAIRES
router.get("/", authenticateToken, (req, res) => {
  try {
    const questionnaires = db.prepare(`
      SELECT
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
      LEFT JOIN questions qu ON qu.questionnaire_id = q.id
      LEFT JOIN responses r ON r.questionnaire_id = q.id
      WHERE q.owner_id = ?
      GROUP BY q.id
      ORDER BY q.created_at DESC
    `).all(req.workspaceOwnerId);

    res.json({ questionnaires });

  } catch (error) {
    console.error("List questionnaires error:", error);

    res.status(500).json({
      message: "Could not load questionnaires."
    });
  }
});

// PUBLISH QUESTIONNAIRE
router.post("/:id/publish", authenticateToken, (req, res) => {
  try {
    const questionnaireId = Number(req.params.id);

    if (!Number.isInteger(questionnaireId) || questionnaireId < 1) {
      return res.status(400).json({
        message: "Invalid questionnaire ID."
      });
    }

    const questionnaire = db.prepare(`
      SELECT id, public_token
      FROM questionnaires
      WHERE id = ? AND owner_id = ?
    `).get(questionnaireId, req.workspaceOwnerId);

    if (!questionnaire) {
      return res.status(404).json({
        message: "Questionnaire not found."
      });
    }

    const questionCount = db.prepare(`
      SELECT COUNT(*) AS total
      FROM questions
      WHERE questionnaire_id = ?
    `).get(questionnaireId).total;

    if (questionCount === 0) {
      return res.status(400).json({
        message: "Add at least one question before publishing."
      });
    }

    let publicToken = questionnaire.public_token;

    if (!publicToken) {
      publicToken = createPublicToken();

      db.prepare(`
        UPDATE questionnaires
        SET public_token = ?,
            status = 'published',
            published_at = CURRENT_TIMESTAMP
        WHERE id = ? AND owner_id = ?
      `).run(
        publicToken,
        questionnaireId,
        req.workspaceOwnerId
      );

    } else {
      db.prepare(`
        UPDATE questionnaires
        SET status = 'published',
            published_at = COALESCE(published_at, CURRENT_TIMESTAMP)
        WHERE id = ? AND owner_id = ?
      `).run(
        questionnaireId,
        req.workspaceOwnerId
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

// UNPUBLISH QUESTIONNAIRE
router.post("/:id/unpublish", authenticateToken, (req, res) => {
  try {
    const questionnaireId = Number(req.params.id);

    if (!Number.isInteger(questionnaireId) || questionnaireId < 1) {
      return res.status(400).json({
        message: "Invalid questionnaire ID."
      });
    }

    const result = db.prepare(`
      UPDATE questionnaires
      SET status = 'draft'
      WHERE id = ? AND owner_id = ?
    `).run(
      questionnaireId,
      req.workspaceOwnerId
    );

    if (result.changes === 0) {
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

// GET PUBLIC QUESTIONNAIRE
router.get("/public/:token", (req, res) => {
  try {
    const questionnaire = db.prepare(`
      SELECT id, title, description
      FROM questionnaires
      WHERE public_token = ? AND status = 'published'
    `).get(req.params.token);

    if (!questionnaire) {
      return res.status(404).json({
        message: "This questionnaire is unavailable or unpublished."
      });
    }

    const questions = db.prepare(`
      SELECT
        id,
        question_text,
        question_type,
        options,
        position
      FROM questions
      WHERE questionnaire_id = ?
      ORDER BY position ASC
    `).all(questionnaire.id).map(question => ({
      ...question,
      required: 1,
      options: parseOptions(question.options)
    }));

    res.json({
      questionnaire: {
        ...questionnaire,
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

// SUBMIT PUBLIC RESPONSE
router.post("/public/:token/responses", (req, res) => {
  try {
    const questionnaire = db.prepare(`
      SELECT id
      FROM questionnaires
      WHERE public_token = ? AND status = 'published'
    `).get(req.params.token);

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

    // NAME IS COMPULSORY.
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

    // GMAIL ADDRESS IS COMPULSORY.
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

    const questions = db.prepare(`
      SELECT id, question_text, question_type, options
      FROM questions
      WHERE questionnaire_id = ?
      ORDER BY position ASC
    `).all(questionnaire.id);

    if (questions.length === 0) {
      return res.status(400).json({
        message: "This questionnaire has no questions."
      });
    }

    // EVERY QUESTION MUST BE ANSWERED.
    if (answers.length !== questions.length) {
      return res.status(400).json({
        message: "Please answer every question."
      });
    }

    const questionMap = new Map(
      questions.map(question => [question.id, question])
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

      // MULTIPLE CHOICE AND DROPDOWN.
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

      // CHECKBOX: AT LEAST ONE VALID OPTION.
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

      // TEXT, LONG TEXT, EMAIL AND DATE.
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

      // EMAIL QUESTION VALIDATION.
      if (question.question_type === "email") {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
          return res.status(400).json({
            message: `Please enter a valid email for: ${question.question_text}`
          });
        }
      }

      // NUMBER QUESTION VALIDATION.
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

      // RATING MUST BE BETWEEN 1 AND 5.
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

      // DATE QUESTION VALIDATION.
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

    // SAVE RESPONSE AND ALL ANSWERS IN ONE DATABASE TRANSACTION.
    const saveResponse = db.transaction(() => {
      const responseResult = db.prepare(`
        INSERT INTO responses (
          questionnaire_id,
          participant_name,
          participant_email
        )
        VALUES (?, ?, ?)
      `).run(
        questionnaire.id,
        cleanName,
        cleanEmail
      );

      const responseId = responseResult.lastInsertRowid;

      const insertAnswer = db.prepare(`
        INSERT INTO answers (
          response_id,
          question_id,
          answer_text
        )
        VALUES (?, ?, ?)
      `);

      for (const answer of validatedAnswers) {
        insertAnswer.run(
          responseId,
          answer.questionId,
          answer.answerText
        );
      }

      return responseId;
    });

    const responseId = saveResponse();

    res.status(201).json({
      message: "Your response has been submitted successfully.",
      responseId
    });

  } catch (error) {
    console.error("Submit response error:", error);

    res.status(500).json({
      message: "Could not submit your response."
    });
  }
});

module.exports = router;
