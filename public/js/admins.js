
const token = sessionStorage.getItem("authToken");

const addAdminForm = document.getElementById("addAdminForm");
const adminMessage = document.getElementById("adminMessage");
const adminsTableBody = document.getElementById("adminsTableBody");
const adminsLoading = document.getElementById("adminsLoading");
const adminsEmptyMessage = document.getElementById("adminsEmptyMessage");
const createAdminButton = document.getElementById("createAdminButton");

if (!token) {
    window.location.href = "/";
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

async function apiRequest(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            ...(options.headers || {})
        }
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.message || "Something went wrong.");
    }

    return data;
}

function showMessage(message, success = false) {
    adminMessage.textContent = message;
    adminMessage.style.color = success ? "green" : "red";
}

function formatDate(date) {
    if (!date) return "—";

    const parsedDate = new Date(date.replace(" ", "T") + "Z");

    return Number.isNaN(parsedDate.getTime())
        ? date
        : parsedDate.toLocaleString();
}

async function loadAdmins() {
    adminsLoading.hidden = false;
    adminsTableBody.innerHTML = "";
    adminsEmptyMessage.hidden = true;

    try {
        const data = await apiRequest("/api/auth/admins");

        const admins = Array.isArray(data)
            ? data
            : data.admins || data.users || [];

        adminsLoading.hidden = true;

        if (admins.length === 0) {
            adminsEmptyMessage.hidden = false;
            return;
        }

        adminsTableBody.innerHTML = admins.map(admin => {
            const active = Number(admin.is_active) === 1;

            return `
                <tr>
                    <td>${escapeHTML(admin.full_name)}</td>
                    <td>${escapeHTML(admin.email)}</td>
                    <td>
                        <span>${active ? "Active" : "Inactive"}</span>
                    </td>
                    <td>${escapeHTML(formatDate(admin.created_at))}</td>
                    <td>
                        <button
                            type="button"
                            onclick="editAdmin(${Number(admin.id)}, '${escapeHTML(admin.full_name).replace(/'/g, "\\'")}', '${escapeHTML(admin.email).replace(/'/g, "\\'")}')"
                        >
                            Edit
                        </button>

                        <button
                            type="button"
                            onclick="changeAdminStatus(${Number(admin.id)}, ${active ? 0 : 1})"
                        >
                            ${active ? "Deactivate" : "Activate"}
                        </button>

                        <button
                            type="button"
                            onclick="deleteAdmin(${Number(admin.id)})"
                        >
                            Delete
                        </button>
                    </td>
                </tr>
            `;
        }).join("");

    } catch (error) {
        adminsLoading.hidden = true;
        adminsLoading.textContent = error.message;
    }
}

addAdminForm.addEventListener("submit", async event => {
    event.preventDefault();

    const fullName = document.getElementById("adminName").value.trim();
    const email = document.getElementById("adminEmail").value.trim();
    const password = document.getElementById("adminPassword").value;

    createAdminButton.disabled = true;
    showMessage("Creating administrator...");

    try {
        await apiRequest("/api/auth/admins", {
            method: "POST",
            body: JSON.stringify({
                full_name: fullName,
                email,
                password
            })
        });

        addAdminForm.reset();
        showMessage("Administrator created successfully.", true);
        await loadAdmins();

    } catch (error) {
        showMessage(error.message);
    } finally {
        createAdminButton.disabled = false;
    }
});

async function editAdmin(id, currentName, currentEmail) {
    const fullName = prompt("Enter the new full name:", currentName);

    if (fullName === null) return;

    const email = prompt("Enter the new email address:", currentEmail);

    if (email === null) return;

    if (!fullName.trim() || !email.trim()) {
        alert("Name and email are required.");
        return;
    }

    try {
        await apiRequest(`/api/auth/admins/${id}`, {
            method: "PUT",
            body: JSON.stringify({
                full_name: fullName.trim(),
                email: email.trim()
            })
        });

        alert("Administrator updated successfully.");
        await loadAdmins();

    } catch (error) {
        alert(error.message);
    }
}

async function changeAdminStatus(id, isActive) {
    const action = isActive ? "activate" : "deactivate";

    if (!confirm(`Are you sure you want to ${action} this administrator?`)) {
        return;
    }

    try {
        await apiRequest(`/api/auth/admins/${id}/status`, {
            method: "PATCH",
            body: JSON.stringify({
                is_active: Boolean(isActive)
            })
        });

        await loadAdmins();

    } catch (error) {
        alert(error.message);
    }
}

async function deleteAdmin(id) {
    if (!confirm("Are you sure you want to permanently delete this administrator?")) {
        return;
    }

    try {
        await apiRequest(`/api/auth/admins/${id}`, {
            method: "DELETE"
        });

        alert("Administrator deleted successfully.");
        await loadAdmins();

    } catch (error) {
        alert(error.message);
    }
}

window.editAdmin = editAdmin;
window.changeAdminStatus = changeAdminStatus;
window.deleteAdmin = deleteAdmin;

loadAdmins();
