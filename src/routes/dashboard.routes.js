
const express = require("express");
const jwt = require("jsonwebtoken");
const pool = require("../database/postgres");

const router = express.Router();

// ========================================
// AUTHENTICATION
// ========================================

async function authenticateToken(req, res, next) {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
            status: "error",
            message: "Please log in to continue."
        });
    }

    if (!process.env.JWT_SECRET) {
        return res.status(500).json({
            status: "error",
            message: "Authentication is not configured."
        });
    }

    try {
        const decoded = jwt.verify(
            authHeader.slice(7),
            process.env.JWT_SECRET
        );

        const result = await pool.query(
            `SELECT id, full_name, email, role, is_active, owner_id
             FROM users
             WHERE id = $1`,
            [decoded.id]
        );

        const user = result.rows[0];

        if (!user) {
            return res.status(401).json({
                status: "error",
                message: "Your account could not be found."
            });
        }

        if (Number(user.is_active) === 0) {
            return res.status(403).json({
                status: "error",
                message: "Your account has been deactivated."
            });
        }

        if (!["owner", "admin"].includes(user.role)) {
            return res.status(403).json({
                status: "error",
                message: "You do not have permission to access this dashboard."
            });
        }

        const workspaceOwnerId =
            user.role === "owner" ? user.id : user.owner_id;

        if (!workspaceOwnerId) {
            return res.status(403).json({
                status: "error",
                message: "Your account is not connected to a workspace."
            });
        }

        const ownerResult = await pool.query(
            `SELECT id
             FROM users
             WHERE id = $1 AND role = 'owner'`,
            [workspaceOwnerId]
        );

        if (ownerResult.rows.length === 0) {
            return res.status(403).json({
                status: "error",
                message: "The workspace owner account could not be found."
            });
        }

        user.id = Number(user.id);
        user.owner_id = user.owner_id === null
            ? null
            : Number(user.owner_id);

        req.user = user;
        req.workspaceOwnerId = Number(workspaceOwnerId);

        next();

    } catch (error) {
        if (
            error.name === "JsonWebTokenError" ||
            error.name === "TokenExpiredError"
        ) {
            return res.status(401).json({
                status: "error",
                message: "Your login session has expired. Please log in again."
            });
        }

        console.error("Dashboard authentication error:", error);

        return res.status(500).json({
            status: "error",
            message: "Could not authenticate dashboard request."
        });
    }
}

// ========================================
// DASHBOARD STATISTICS
// ========================================

router.get("/stats", authenticateToken, async (req, res) => {
    try {
        const ownerId = req.workspaceOwnerId;

        const questionnairesResult = await pool.query(
            `SELECT COUNT(*) AS total
             FROM questionnaires
             WHERE owner_id = $1`,
            [ownerId]
        );

        const responsesResult = await pool.query(
            `SELECT COUNT(*) AS total
             FROM responses r
             INNER JOIN questionnaires q
                ON r.questionnaire_id = q.id
             WHERE q.owner_id = $1`,
            [ownerId]
        );

        const administratorsResult = await pool.query(
            `SELECT COUNT(*) AS total
             FROM users
             WHERE role = 'admin'
             AND owner_id = $1`,
            [ownerId]
        );

        res.json({
            status: "success",
            user: {
                id: req.user.id,
                full_name: req.user.full_name,
                email: req.user.email,
                role: req.user.role
            },
            statistics: {
                questionnaires: Number(
                    questionnairesResult.rows[0].total
                ),
                responses: Number(
                    responsesResult.rows[0].total
                ),
                administrators: Number(
                    administratorsResult.rows[0].total
                )
            }
        });

    } catch (error) {
        console.error("Dashboard statistics error:", error);

        res.status(500).json({
            status: "error",
            message: "Could not load dashboard statistics."
        });
    }
});

// ========================================
// REPORTS AND ANALYTICS
// ========================================

router.get("/analytics", authenticateToken, async (req, res) => {
    try {
        const ownerId = req.workspaceOwnerId;

        const questionnaireStatsResult = await pool.query(
            `SELECT
                COUNT(*) AS total,
                COUNT(*) FILTER (
                    WHERE status = 'published'
                ) AS published,
                COUNT(*) FILTER (
                    WHERE status = 'draft'
                ) AS drafts
             FROM questionnaires
             WHERE owner_id = $1`,
            [ownerId]
        );

        const responseStatsResult = await pool.query(
            `SELECT
                COUNT(r.id) AS total,
                COUNT(DISTINCT r.questionnaire_id)
                    AS questionnaires_with_responses
             FROM responses r
             INNER JOIN questionnaires q
                ON r.questionnaire_id = q.id
             WHERE q.owner_id = $1`,
            [ownerId]
        );

        const monthlyResponsesResult = await pool.query(
            `SELECT
                TO_CHAR(
                    DATE_TRUNC('month', r.submitted_at),
                    'YYYY-MM'
                ) AS month,
                COUNT(*) AS total
             FROM responses r
             INNER JOIN questionnaires q
                ON r.questionnaire_id = q.id
             WHERE q.owner_id = $1
             AND r.submitted_at >= NOW() - INTERVAL '6 months'
             GROUP BY DATE_TRUNC('month', r.submitted_at)
             ORDER BY DATE_TRUNC('month', r.submitted_at) ASC`,
            [ownerId]
        );

        const questionnairePerformanceResult = await pool.query(
            `SELECT
                q.id,
                q.title,
                q.status,
                q.created_at,
                COUNT(r.id) AS response_count
             FROM questionnaires q
             LEFT JOIN responses r
                ON r.questionnaire_id = q.id
             WHERE q.owner_id = $1
             GROUP BY q.id
             ORDER BY COUNT(r.id) DESC, q.created_at DESC`,
            [ownerId]
        );

        const totalQuestionsResult = await pool.query(
            `SELECT COUNT(*) AS total
             FROM questions qu
             INNER JOIN questionnaires q
                ON qu.questionnaire_id = q.id
             WHERE q.owner_id = $1`,
            [ownerId]
        );

        const questionnaireStats = questionnaireStatsResult.rows[0];
        const responseStats = responseStatsResult.rows[0];

        const monthlyResponses = monthlyResponsesResult.rows.map(row => ({
            month: row.month,
            total: Number(row.total)
        }));

        const questionnairePerformance =
            questionnairePerformanceResult.rows.map(row => ({
                ...row,
                id: Number(row.id),
                response_count: Number(row.response_count)
            }));

        res.json({
            status: "success",
            analytics: {
                questionnaires: {
                    total: Number(questionnaireStats.total),
                    published: Number(questionnaireStats.published),
                    drafts: Number(questionnaireStats.drafts)
                },
                responses: {
                    total: Number(responseStats.total),
                    questionnairesWithResponses:
                        Number(responseStats.questionnaires_with_responses)
                },
                totalQuestions: Number(totalQuestionsResult.rows[0].total),
                monthlyResponses,
                questionnairePerformance
            }
        });

    } catch (error) {
        console.error("Analytics error:", error);

        res.status(500).json({
            status: "error",
            message: "Could not load analytics."
        });
    }
});

module.exports = router;
