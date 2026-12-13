
// ========================================
// QUESTIONNAIRE PLATFORM DASHBOARD
// ========================================

const token = sessionStorage.getItem("authToken");
const savedUser = sessionStorage.getItem("user");

const redirectToLogin = () => {
  sessionStorage.removeItem("authToken");
  sessionStorage.removeItem("user");
  window.location.href = "/login.html";
};

// Check login information
if (!token || !savedUser) {
  redirectToLogin();
} else {
  try {
    const user = JSON.parse(savedUser);

    if (!user || !user.full_name || !user.id) {
      throw new Error("Invalid saved user information.");
    }

    // Display user information
    const welcomeMessage = document.getElementById("welcomeMessage");
    const sidebarName = document.getElementById("sidebarName");
    const sidebarRole = document.getElementById("sidebarRole");

    if (welcomeMessage) {
      welcomeMessage.textContent = `Welcome, ${user.full_name}!`;
    }

    if (sidebarName) {
      sidebarName.textContent = user.full_name;
    }

    if (sidebarRole) {
      sidebarRole.textContent = user.role || "User";
    }

    // Create initials for profile avatars
    const initials = user.full_name
      .trim()
      .split(/\s+/)
      .map((part) => part.charAt(0))
      .join("")
      .substring(0, 2)
      .toUpperCase();

    const profileAvatar = document.getElementById("profileAvatar");
    const topAvatar = document.getElementById("topAvatar");

    if (profileAvatar) {
      profileAvatar.textContent = initials;
    }

    if (topAvatar) {
      topAvatar.textContent = initials;
    }

    // Load actual dashboard statistics
    async function loadDashboardStats() {
      const questionnaireCount =
        document.getElementById("questionnaireCount");

      const responseCount =
        document.getElementById("responseCount");

      const adminCount =
        document.getElementById("adminCount");

      // Show loading state
      if (questionnaireCount) questionnaireCount.textContent = "...";
      if (responseCount) responseCount.textContent = "...";
      if (adminCount) adminCount.textContent = "...";

      try {
        const response = await fetch("/api/dashboard/stats", {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
          }
        });

        const data = await response.json();

        if (response.status === 401) {
          redirectToLogin();
          return;
        }

        if (!response.ok || data.status !== "success") {
          throw new Error(
            data.message || "Unable to load dashboard information."
          );
        }

        // Update displayed user information from the server
        if (data.user) {
          if (welcomeMessage) {
            welcomeMessage.textContent =
              `Welcome, ${data.user.full_name}!`;
          }

          if (sidebarName) {
            sidebarName.textContent = data.user.full_name;
          }

          if (sidebarRole) {
            sidebarRole.textContent = data.user.role || "User";
          }
        }

        // Display real database statistics
        if (questionnaireCount) {
          questionnaireCount.textContent =
            data.statistics.questionnaires;
        }

        if (responseCount) {
          responseCount.textContent =
            data.statistics.responses;
        }

        if (adminCount) {
          adminCount.textContent =
            data.statistics.administrators;
        }

      } catch (error) {
        console.error("Dashboard statistics error:", error);

        if (questionnaireCount) questionnaireCount.textContent = "—";
        if (responseCount) responseCount.textContent = "—";
        if (adminCount) adminCount.textContent = "—";
      }
    }

    loadDashboardStats();

  } catch (error) {
    console.error("Dashboard session error:", error);
    redirectToLogin();
  }
}

// ========================================
// LOGOUT
// ========================================

const logoutButton = document.getElementById("logoutButton");

if (logoutButton) {
  logoutButton.addEventListener("click", () => {
    sessionStorage.removeItem("authToken");
    sessionStorage.removeItem("user");

    window.location.href = "/login.html";
  });
}

// ========================================
// MOBILE SIDEBAR
// ========================================

const menuButton = document.getElementById("menuButton");
const sidebar = document.getElementById("sidebar");

if (menuButton && sidebar) {
  menuButton.addEventListener("click", () => {
    sidebar.classList.toggle("open");
  });
}

// Close sidebar after selecting a navigation link
const navigationLinks = document.querySelectorAll(".nav-link");

navigationLinks.forEach((link) => {
  link.addEventListener("click", () => {
    if (sidebar) {
      sidebar.classList.remove("open");
    }
  });
});
