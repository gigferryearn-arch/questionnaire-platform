
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const pool = require("../database/postgres");

const router = express.Router();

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

async function authenticateToken(req, res, next) {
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

        const result = await pool.query(
            `SELECT id, full_name, email, role, is_active, owner_id
             FROM users
             WHERE id = $1`,
            [decoded.id]
        );

        const user = result.rows[0];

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
            await pool.query(
                "UPDATE users SET owner_id = id WHERE id = $1",
                [user.id]
            );

            user.owner_id = user.id;
        }

        if (user.role === "admin" && !user.owner_id) {
            return res.status(403).json({
                status: "error",
                message: "Your administrator account is not connected to an owner."
            });
        }

        user.id = Number(user.id);
        user.owner_id = user.owner_id === null
            ? null
            : Number(user.owner_id);

        req.user = user;

        req.workspaceOwnerId = user.role === "owner"
            ? user.id
            : user.owner_id;

        next();

    } catch (error) {
        if (error.name === "JsonWebTokenError" ||
            error.name === "TokenExpiredError") {
            return res.status(403).json({
                status: "error",
                message: "Invalid or expired login session."
            });
        }

        console.error("Authentication error:", error);

        return res.status(500).json({
            status: "error",
            message: "Authentication failed."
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
    const client = await pool.connect();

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

        const cleanEmail = email.toLowerCase().trim();
        const cleanName = full_name.trim();

        await client.query("BEGIN");

        // Serialize owner registration to prevent multiple first owners.
        await client.query(
            "LOCK TABLE users IN EXCLUSIVE MODE"
        );

        const ownerExists = await client.query(
            "SELECT id FROM users WHERE role = 'owner' LIMIT 1"
        );

        if (ownerExists.rows.length > 0) {
            await client.query("ROLLBACK");

            return res.status(403).json({
                status: "error",
                message: "Owner registration is closed."
            });
        }

        const existingUser = await client.query(
            "SELECT id FROM users WHERE email = $1",
            [cleanEmail]
        );

        if (existingUser.rows.length > 0) {
            await client.query("ROLLBACK");

            return res.status(409).json({
                status: "error",
                message: "An account with this email already exists."
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const result = await client.query(
            `INSERT INTO users (
                full_name, email, password, role, is_active
            )
            VALUES ($1, $2, $3, 'owner', 1)
            RETURNING id`,
            [cleanName, cleanEmail, hashedPassword]
        );

        const ownerId = Number(result.rows[0].id);

        await client.query(
            "UPDATE users SET owner_id = id WHERE id = $1",
            [ownerId]
        );

        await client.query("COMMIT");

        res.status(201).json({
            status: "success",
            message: "Owner account created successfully.",
            user: {
                id: ownerId,
                full_name: cleanName,
                email: cleanEmail,
                role: "owner"
            }
        });

    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});

        console.error("Registration error:", error);

        res.status(500).json({
            status: "error",
            message: "Registration failed."
        });

    } finally {
        client.release();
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

        const result = await pool.query(
            `SELECT *
             FROM users
             WHERE email = $1`,
            [email.toLowerCase().trim()]
        );

        const user = result.rows[0];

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
                id: Number(user.id),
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
                id: Number(user.id),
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
    async (req, res) => {
        try {
            const result = await pool.query(
                `SELECT
                    id,
                    full_name,
                    email,
                    role,
                    is_active,
                    created_at
                 FROM users
                 WHERE role = 'admin' AND owner_id = $1
                 ORDER BY created_at DESC`,
                [req.workspaceOwnerId]
            );

            const admins = result.rows.map(admin => ({
                ...admin,
                id: Number(admin.id),
                is_active: Number(admin.is_active)
            }));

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
            const cleanName = full_name.trim();

            const existingUser = await pool.query(
                "SELECT id FROM users WHERE email = $1",
                [cleanEmail]
            );

            if (existingUser.rows.length > 0) {
                return res.status(409).json({
                    status: "error",
                    message: "An account with this email already exists."
                });
            }

            const hashedPassword = await bcrypt.hash(password, 12);

            const result = await pool.query(
                `INSERT INTO users (
                    full_name,
                    email,
                    password,
                    role,
                    is_active,
                    owner_id
                )
                VALUES ($1, $2, $3, 'admin', 1, $4)
                RETURNING id`,
                [
                    cleanName,
                    cleanEmail,
                    hashedPassword,
                    req.workspaceOwnerId
                ]
            );

            res.status(201).json({
                status: "success",
                message: "Administrator created successfully.",
                admin: {
                    id: Number(result.rows[0].id),
                    full_name: cleanName,
                    email: cleanEmail,
                    role: "admin",
                    is_active: 1
                }
            });

        } catch (error) {
            console.error("Create administrator error:", error);

            if (error.code === "23505") {
                return res.status(409).json({
                    status: "error",
                    message: "An account with this email already exists."
                });
            }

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
    async (req, res) => {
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

            const cleanEmail = email.toLowerCase().trim();

            const admin = await pool.query(
                `SELECT id
                 FROM users
                 WHERE id = $1 AND role = 'admin' AND owner_id = $2`,
                [adminId, req.workspaceOwnerId]
            );

            if (admin.rows.length === 0) {
                return res.status(404).json({
                    status: "error",
                    message: "Administrator not found."
                });
            }

            const duplicate = await pool.query(
                `SELECT id
                 FROM users
                 WHERE email = $1 AND id != $2`,
                [cleanEmail, adminId]
            );

            if (duplicate.rows.length > 0) {
                return res.status(409).json({
                    status: "error",
                    message: "This email address is already in use."
                });
            }

            await pool.query(
                `UPDATE users
                 SET full_name = $1, email = $2
                 WHERE id = $3 AND role = 'admin' AND owner_id = $4`,
                [
                    full_name.trim(),
                    cleanEmail,
                    adminId,
                    req.workspaceOwnerId
                ]
            );

            res.json({
                status: "success",
                message: "Administrator details updated successfully."
            });

        } catch (error) {
            console.error("Update administrator error:", error);

            if (error.code === "23505") {
                return res.status(409).json({
                    status: "error",
                    message: "This email address is already in use."
                });
            }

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
    async (req, res) => {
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

            const result = await pool.query(
                `UPDATE users
                 SET is_active = $1
                 WHERE id = $2 AND role = 'admin' AND owner_id = $3
                 RETURNING id`,
                [
                    is_active ? 1 : 0,
                    adminId,
                    req.workspaceOwnerId
                ]
            );

            if (result.rows.length === 0) {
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
    async (req, res) => {
        try {
            const adminId = Number(req.params.id);

            if (!Number.isInteger(adminId) || adminId < 1) {
                return res.status(400).json({
                    status: "error",
                    message: "Invalid administrator ID."
                });
            }

            const result = await pool.query(
                `DELETE FROM users
                 WHERE id = $1 AND role = 'admin' AND owner_id = $2
                 RETURNING id`,
                [adminId, req.workspaceOwnerId]
            );

            if (result.rows.length === 0) {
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
