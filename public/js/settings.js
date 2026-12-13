
// ========================================
// QUESTIONNAIRE PLATFORM SETTINGS
// ========================================

const token = sessionStorage.getItem("authToken");
const savedUser = sessionStorage.getItem("user");

const nameField = document.getElementById("settingsName");
const emailField = document.getElementById("settingsEmail");
const roleField = document.getElementById("settingsRole");
const settingsMessage = document.getElementById("settingsMessage");
const logoutButton = document.getElementById("logoutButton");

// Redirect to login and clear expired session.
function redirectToLogin() {
    sessionStorage.removeItem("authToken");
    sessionStorage.removeItem("user");
    window.location.href = "/login.html";
}

// Display account information.
function displayUser(user) {
    if (nameField) {
        nameField.value = user.full_name || "";
    }

    if (emailField) {
        emailField.value = user.email || "";
    }

    if (roleField) {
        roleField.value = user.role || "User";
    }
}

// Check login session.
async function loadSettings() {
    if (!token || !savedUser) {
        redirectToLogin();
        return;
    }

    try {
        const user = JSON.parse(savedUser);

        if (!user || !user.id) {
            throw new Error("Invalid account information.");
        }

        // Display saved information immediately.
        displayUser(user);

        // Get current account information from the server.
        const response = await fetch("/api/dashboard/stats", {
            method: "GET",
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        const data = await response.json();

        if (response.status === 401) {
            redirectToLogin();
            return;
        }

        if (!response.ok || data.status !== "success") {
            throw new Error(
                data.message || "Unable to load account information."
            );
        }

        if (data.user) {
            displayUser(data.user);

            // Keep the saved user information updated.
            sessionStorage.setItem(
                "user",
                JSON.stringify(data.user)
            );
        }

        if (settingsMessage) {
            settingsMessage.textContent = "Account information loaded.";
            settingsMessage.className = "success-message";
        }

    } catch (error) {
        console.error("Settings error:", error);

        if (settingsMessage) {
            settingsMessage.textContent = error.message;
            settingsMessage.className = "error-message";
        }
    }
}

// Sign out.
if (logoutButton) {
    logoutButton.addEventListener("click", () => {
        const confirmed = confirm("Are you sure you want to sign out?");

        if (!confirmed) return;

        sessionStorage.removeItem("authToken");
        sessionStorage.removeItem("user");

        window.location.href = "/login.html";
    });
}

// Start settings page.
loadSettings();
