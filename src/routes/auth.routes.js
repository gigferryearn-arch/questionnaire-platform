
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const db = require("../database/db");

const router = express.Router();

// ========================================
// DATABASE MIGRATION
// ========================================

function ensureColumn(table, column, definition) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();

    if (!columns.some(item => item.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
}

ensureColumn("users", "is_active", "INTEGER NOT NULL DEFAULT 1");
ensureColumn("users", "owner_id", "INTEGER");

// Connect the existing owner to their own workspace.
const existingOwner = db.prepare(`
    SELECT id
    FROM users
    WHERE role = 'owner'
    ORDER BY id ASC
    LIMIT 1
`).get();

if (existingOwner) {
    db.prepare(`
        UPDATE users
        SET owner_id = id
        WHERE role = 'owner' AND owner_id IS NULL
    `).run();

    // Connect existing administrators to the owner.
    db.prepare(`
        UPDATE users
        SET owner_id = ?
        WHERE role = 'admin' AND owner_id IS NULL
    `).run(existingOwner.id);

    // Move any questionnaires previously created by administrators
    // into the owner's workspace.
    const admins = db.prepare(`
        SELECT id
        FROM users
        WHERE role = 'admin' AND owner_id = ?
    `).all(existingOwner.id);

    const moveQuestionnaires = db.prepare(`
        UPDATE questionnaires
        SET owner_id = ?
        WHERE owner_id = ?
    `);

    for (const admin of admins) {
        moveQuestionnaires.run(existingOwner.id, admin.id);
    }
}

// ========================================
// VALIDATION
// ========================================

function isValidEmail(email) {
    return typeof email === "string" &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

// ========================================
// AUTHENTICATION
// ========================================

function authenticateToken(req, res, next) {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(" ")[1];

    if (!token) {
        return res.status(401).json({
            status: "error",
            message: "Authentication required."
        });
    }

    try {
        if (!process.env.JWT_SECRET) {
            return res.status(500).json({
                status: "error",
                message: "Authentication is not configured."
            });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET);

        const user = db.prepare(`
            SELECT id, full_name, email, role, is_active, owner_id
            FROM users
            WHERE id = ?
        `).get(decoded.id);

        if (!user || !user.is_active) {
            return res.status(401).json({
                status: "error",
                message: "Your account is unavailable."
            });
        }

        if (!["owner", "admin"].includes(user.role)) {
            return res.status(403).json({
                status: "error",
                message: "You do not have permission to access this platform."
            });
        }

        if (user.role === "owner" && !user.owner_id) {
            db.prepare(`
                UPDATE users SET owner_id = id WHERE id = ?
            `).run(user.id);

            user.owner_id = user.id;
        }

        if (user.role === "admin" && !user.owner_id) {
            return res.status(403).json({
                status: "error",
                message: "Your administrator account is not connected to an owner."
            });
        }

        req.user = user;
        req.workspaceOwnerId = user.role === "owner"
            ? user.id
            : user.owner_id;

        next();

    } catch (error) {
        return res.status(403).json({
            status: "error",
            message: "Invalid or expired login session."
        });
    }
}

function requireOwner(req, res, next) {
    if (!req.user || req.user.role !== "owner") {
        return res.status(403).json({
            status: "error",
            message: "Only the owner can manage administrators."
        });
    }

    next();
}

// ========================================
// OWNER REGISTRATION
// ========================================

router.post("/register", async (req, res) => {
    try {
        const { full_name, email, password } = req.body;

        if (
            typeof full_name !== "string" ||
            !full_name.trim() ||
            typeof email !== "string" ||
            !email.trim() ||
            typeof password !== "string" ||
            !password
        ) {
            return res.status(400).json({
                status: "error",
                message: "Full name, email and password are required."
            });
        }

        if (!isValidEmail(email)) {
            return res.status(400).json({
                status: "error",
                message: "Please enter a valid email address."
            });
        }

        if (password.length < 8 || full_name.trim().length > 120) {
            return res.status(400).json({
                status: "error",
                message: "Password must contain at least 8 characters and name must not exceed 120 characters."
            });
        }

        const ownerExists = db.prepare(`
            SELECT id FROM users WHERE role = 'owner' LIMIT 1
        `).get();

        if (ownerExists) {
            return res.status(403).json({
                status: "error",
                message: "Owner registration is closed."
            });
        }

        const cleanEmail = email.toLowerCase().trim();

        const existingUser = db.prepare(`
            SELECT id FROM users WHERE email = ?
        `).get(cleanEmail);

        if (existingUser) {
            return res.status(409).json({
                status: "error",
                message: "An account with this email already exists."
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const result = db.prepare(`
            INSERT INTO users (
                full_name, email, password, role, is_active
            )
            VALUES (?, ?, ?, 'owner', 1)
        `).run(
            full_name.trim(),
            cleanEmail,
            hashedPassword
        );

        const ownerId = Number(result.lastInsertRowid);

        db.prepare(`
            UPDATE users SET owner_id = id WHERE id = ?
        `).run(ownerId);

        res.status(201).json({
            status: "success",
            message: "Owner account created successfully.",
            user: {
                id: ownerId,
                full_name: full_name.trim(),
                email: cleanEmail,
                role: "owner"
            }
        });

    } catch (error) {
        console.error("Registration error:", error);

        res.status(500).json({
            status: "error",
            message: "Registration failed."
        });
    }
});

// ========================================
// LOGIN
// ========================================

router.post("/login", async (req, res) => {
    try {
        const { email, password } = req.body;

        if (
            typeof email !== "string" ||
            !email.trim() ||
            typeof password !== "string" ||
            !password
        ) {
            return res.status(400).json({
                status: "error",
                message: "Email and password are required."
            });
        }

        const user = db.prepare(`
            SELECT *
            FROM users
            WHERE email = ?
        `).get(email.toLowerCase().trim());

        if (!user) {
            return res.status(401).json({
                status: "error",
                message: "Invalid email or password."
            });
        }

        const passwordMatches = await bcrypt.compare(
            password,
            user.password
        );

        if (!passwordMatches) {
            return res.status(401).json({
                status: "error",
                message: "Invalid email or password."
            });
        }

        if (!user.is_active) {
            return res.status(403).json({
                status: "error",
                message: "Your account has been deactivated. Contact the owner."
            });
        }

        if (!process.env.JWT_SECRET) {
            return res.status(500).json({
                status: "error",
                message: "Authentication is not configured."
            });
        }

        const token = jwt.sign(
            {
                id: user.id,
                email: user.email,
                role: user.role
            },
            process.env.JWT_SECRET,
            { expiresIn: "1d" }
        );

        res.json({
            status: "success",
            message: "Login successful.",
            token,
            user: {
                id: user.id,
                full_name: user.full_name,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        console.error("Login error:", error);

        res.status(500).json({
            status: "error",
            message: "Login failed."
        });
    }
});

// ========================================
// ADMINISTRATOR MANAGEMENT
// OWNER ONLY
// ========================================

// LIST ADMINISTRATORS
router.get(
    "/admins",
    authenticateToken,
    requireOwner,
    (req, res) => {
        try {
            const admins = db.prepare(`
                SELECT
                    id,
                    full_name,
                    email,
                    role,
                    is_active,
                    created_at
                FROM users
                WHERE role = 'admin' AND owner_id = ?
                ORDER BY created_at DESC
            `).all(req.workspaceOwnerId);

            res.json({
                status: "success",
                admins
            });

        } catch (error) {
            console.error("List administrators error:", error);

            res.status(500).json({
                status: "error",
                message: "Could not load administrators."
            });
        }
    }
);

// CREATE ADMINISTRATOR
router.post(
    "/admins",
    authenticateToken,
    requireOwner,
    async (req, res) => {
        try {
            const { full_name, email, password } = req.body;

            if (
                typeof full_name !== "string" ||
                !full_name.trim() ||
                typeof email !== "string" ||
                !email.trim() ||
                typeof password !== "string" ||
                !password
            ) {
                return res.status(400).json({
                    status: "error",
                    message: "Full name, email and password are required."
                });
            }

            if (full_name.trim().length > 120) {
                return res.status(400).json({
                    status: "error",
                    message: "Full name must not exceed 120 characters."
                });
            }

            if (!isValidEmail(email)) {
                return res.status(400).json({
                    status: "error",
                    message: "Please enter a valid email address."
                });
            }

            if (password.length < 8) {
                return res.status(400).json({
                    status: "error",
                    message: "Password must contain at least 8 characters."
                });
            }

            const cleanEmail = email.toLowerCase().trim();

            const existingUser = db.prepare(`
                SELECT id FROM users WHERE email = ?
            `).get(cleanEmail);

            if (existingUser) {
                return res.status(409).json({
                    status: "error",
                    message: "An account with this email already exists."
                });
            }

            const hashedPassword = await bcrypt.hash(password, 12);

            const result = db.prepare(`
                INSERT INTO users (
                    full_name,
                    email,
                    password,
                    role,
                    is_active,
                    owner_id
                )
                VALUES (?, ?, ?, 'admin', 1, ?)
            `).run(
                full_name.trim(),
                cleanEmail,
                hashedPassword,
                req.workspaceOwnerId
            );

            res.status(201).json({
                status: "success",
                message: "Administrator created successfully.",
                admin: {
                    id: result.lastInsertRowid,
                    full_name: full_name.trim(),
                    email: cleanEmail,
                    role: "admin",
                    is_active: 1
                }
            });

        } catch (error) {
            console.error("Create administrator error:", error);

            res.status(500).json({
                status: "error",
                message: "Could not create administrator."
            });
        }
    }
);

// UPDATE ADMINISTRATOR
router.put(
    "/admins/:id",
    authenticateToken,
    requireOwner,
    (req, res) => {
        try {
            const adminId = Number(req.params.id);
            const { full_name, email } = req.body;

            if (!Number.isInteger(adminId) || adminId < 1) {
                return res.status(400).json({
                    status: "error",
                    message: "Invalid administrator ID."
                });
            }

            if (
                typeof full_name !== "string" ||
                !full_name.trim() ||
                typeof email !== "string" ||
                !email.trim()
            ) {
                return res.status(400).json({
                    status: "error",
                    message: "Full name and email are required."
                });
            }

            if (full_name.trim().length > 120 || !isValidEmail(email)) {
                return res.status(400).json({
                    status: "error",
                    message: "Please provide valid administrator details."
                });
            }

            const admin = db.prepare(`
                SELECT id
                FROM users
                WHERE id = ? AND role = 'admin' AND owner_id = ?
            `).get(adminId, req.workspaceOwnerId);

            if (!admin) {
                return res.status(404).json({
                    status: "error",
                    message: "Administrator not found."
                });
            }

            const cleanEmail = email.toLowerCase().trim();

            const duplicate = db.prepare(`
                SELECT id
                FROM users
                WHERE email = ? AND id != ?
            `).get(cleanEmail, adminId);

            if (duplicate) {
                return res.status(409).json({
                    status: "error",
                    message: "This email address is already in use."
                });
            }

            db.prepare(`
                UPDATE users
                SET full_name = ?, email = ?
                WHERE id = ? AND role = 'admin' AND owner_id = ?
            `).run(
                full_name.trim(),
                cleanEmail,
                adminId,
                req.workspaceOwnerId
            );

            res.json({
                status: "success",
                message: "Administrator details updated successfully."
            });

        } catch (error) {
            console.error("Update administrator error:", error);

            res.status(500).json({
                status: "error",
                message: "Could not update administrator."
            });
        }
    }
);

// ACTIVATE OR DEACTIVATE ADMINISTRATOR
router.patch(
    "/admins/:id/status",
    authenticateToken,
    requireOwner,
    (req, res) => {
        try {
            const adminId = Number(req.params.id);
            const { is_active } = req.body;

            if (
                !Number.isInteger(adminId) ||
                adminId < 1 ||
                typeof is_active !== "boolean"
            ) {
                return res.status(400).json({
                    status: "error",
                    message: "A valid administrator ID and account status are required."
                });
            }

            const result = db.prepare(`
                UPDATE users
                SET is_active = ?
                WHERE id = ? AND role = 'admin' AND owner_id = ?
            `).run(
                is_active ? 1 : 0,
                adminId,
                req.workspaceOwnerId
            );

            if (result.changes === 0) {
                return res.status(404).json({
                    status: "error",
                    message: "Administrator not found."
                });
            }

            res.json({
                status: "success",
                message: is_active
                    ? "Administrator account activated successfully."
                    : "Administrator account deactivated successfully."
            });

        } catch (error) {
            console.error("Change administrator status error:", error);

            res.status(500).json({
                status: "error",
                message: "Could not change administrator status."
            });
        }
    }
);

// DELETE ADMINISTRATOR
router.delete(
    "/admins/:id",
    authenticateToken,
    requireOwner,
    (req, res) => {
        try {
            const adminId = Number(req.params.id);

            if (!Number.isInteger(adminId) || adminId < 1) {
                return res.status(400).json({
                    status: "error",
                    message: "Invalid administrator ID."
                });
            }

            const result = db.prepare(`
                DELETE FROM users
                WHERE id = ? AND role = 'admin' AND owner_id = ?
            `).run(adminId, req.workspaceOwnerId);

            if (result.changes === 0) {
                return res.status(404).json({
                    status: "error",
                    message: "Administrator not found."
                });
            }

            res.json({
                status: "success",
                message: "Administrator deleted successfully."
            });

        } catch (error) {
            console.error("Delete administrator error:", error);

            res.status(500).json({
                status: "error",
                message: "Could not delete administrator."
            });
        }
    }
);

module.exports = router;
