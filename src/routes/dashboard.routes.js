
const express = require("express");
const jwt = require("jsonwebtoken");
const db = require("../database/db");

const router = express.Router();

// ========================================
// AUTHENTICATION
// ========================================

function authenticateToken(req, res, next) {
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

        const user = db.prepare(`
            SELECT id, full_name, email, role, is_active, owner_id
            FROM users
            WHERE id = ?
        `).get(decoded.id);

        if (!user) {
            return res.status(401).json({
                status: "error",
                message: "Your account could not be found."
            });
        }

        if (user.is_active === 0) {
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

        const owner = db.prepare(`
            SELECT id
            FROM users
            WHERE id = ? AND role = 'owner'
        `).get(workspaceOwnerId);

        if (!owner) {
            return res.status(403).json({
                status: "error",
                message: "The workspace owner account could not be found."
            });
        }

        req.user = user;
        req.workspaceOwnerId = workspaceOwnerId;

        next();

    } catch (error) {
        return res.status(401).json({
            status: "error",
            message: "Your login session has expired. Please log in again."
        });
    }
}

// ========================================
// DASHBOARD STATISTICS
// ========================================

router.get("/stats", authenticateToken, (req, res) => {
    try {
        const ownerId = req.workspaceOwnerId;

        const questionnaires = db.prepare(`
            SELECT COUNT(*) AS total
            FROM questionnaires
            WHERE owner_id = ?
        `).get(ownerId).total;

        const responses = db.prepare(`
            SELECT COUNT(*) AS total
            FROM responses r
            INNER JOIN questionnaires q
                ON r.questionnaire_id = q.id
            WHERE q.owner_id = ?
        `).get(ownerId).total;

        const administrators = db.prepare(`
            SELECT COUNT(*) AS total
            FROM users
            WHERE role = 'admin'
            AND owner_id = ?
        `).get(ownerId).total;

        res.json({
            status: "success",
            user: {
                id: req.user.id,
                full_name: req.user.full_name,
                email: req.user.email,
                role: req.user.role
            },
            statistics: {
                questionnaires,
                responses,
                administrators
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

router.get("/analytics", authenticateToken, (req, res) => {
    try {
        const ownerId = req.workspaceOwnerId;

        const questionnaireStats = db.prepare(`
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) AS published,
                SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS drafts
            FROM questionnaires
            WHERE owner_id = ?
        `).get(ownerId);

        const responseStats = db.prepare(`
            SELECT
                COUNT(r.id) AS total,
                COUNT(DISTINCT r.questionnaire_id) AS questionnaires_with_responses
            FROM responses r
            INNER JOIN questionnaires q
                ON r.questionnaire_id = q.id
            WHERE q.owner_id = ?
        `).get(ownerId);

        const monthlyResponses = db.prepare(`
            SELECT
                strftime('%Y-%m', r.submitted_at) AS month,
                COUNT(*) AS total
            FROM responses r
            INNER JOIN questionnaires q
                ON r.questionnaire_id = q.id
            WHERE q.owner_id = ?
            AND r.submitted_at >= datetime('now', '-6 months')
            GROUP BY strftime('%Y-%m', r.submitted_at)
            ORDER BY month ASC
        `).all(ownerId);

        const questionnairePerformance = db.prepare(`
            SELECT
                q.id,
                q.title,
                q.status,
                q.created_at,
                COUNT(r.id) AS response_count
            FROM questionnaires q
            LEFT JOIN responses r
                ON r.questionnaire_id = q.id
            WHERE q.owner_id = ?
            GROUP BY q.id
            ORDER BY response_count DESC, q.created_at DESC
        `).all(ownerId);

        const totalQuestions = db.prepare(`
            SELECT COUNT(*) AS total
            FROM questions qu
            INNER JOIN questionnaires q
                ON qu.questionnaire_id = q.id
            WHERE q.owner_id = ?
        `).get(ownerId).total;

        res.json({
            status: "success",
            analytics: {
                questionnaires: {
                    total: questionnaireStats.total || 0,
                    published: questionnaireStats.published || 0,
                    drafts: questionnaireStats.drafts || 0
                },
                responses: {
                    total: responseStats.total || 0,
                    questionnairesWithResponses:
                        responseStats.questionnaires_with_responses || 0
                },
                totalQuestions,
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
