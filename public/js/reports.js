
const token = sessionStorage.getItem("authToken");

const reportsMessage = document.getElementById("reportsMessage");
const refreshButton = document.getElementById("refreshReports");
const exportButton = document.getElementById("exportReport");

let reportData = null;

if (!token) {
    window.location.href = "/";
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function safeCSV(value) {
    let text = String(value ?? "");

    // Prevent spreadsheet formula execution.
    if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) {
        text = "'" + text;
    }

    return `"${text.replace(/"/g, '""')}"`;
}

function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value.replace(" ", "T") + "Z");

    if (Number.isNaN(date.getTime())) return value;

    return date.toLocaleDateString();
}

function renderMonthlyChart(items) {
    const container = document.getElementById("monthlyChart");

    if (!items || items.length === 0) {
        container.innerHTML = "<p>No response activity available yet.</p>";
        return;
    }

    const max = Math.max(...items.map(item => Number(item.total) || 0), 1);

    container.innerHTML = items.map(item => {
        const count = Number(item.total) || 0;
        const height = Math.max((count / max) * 180, 5);

        const date = new Date(`${item.month}-01T00:00:00`);
        const label = Number.isNaN(date.getTime())
            ? item.month
            : date.toLocaleDateString(undefined, {
                month: "short",
                year: "2-digit"
            });

        return `
            <div class="chart-column">
                <strong>${count}</strong>
                <div class="chart-bar-area">
                    <div class="chart-bar" style="height:${height}px"></div>
                </div>
                <span>${escapeHTML(label)}</span>
            </div>
        `;
    }).join("");
}

function renderPerformance(items) {
    const table = document.getElementById("performanceTable");

    if (!items || items.length === 0) {
        table.innerHTML = `
            <tr><td colspan="4">No questionnaires found.</td></tr>
        `;
        return;
    }

    table.innerHTML = items.map(item => `
        <tr>
            <td>${escapeHTML(item.title)}</td>
            <td>
                <span class="report-status ${item.status === "published" ? "published" : "draft"}">
                    ${escapeHTML(item.status)}
                </span>
            </td>
            <td>${Number(item.response_count) || 0}</td>
            <td>${escapeHTML(formatDate(item.created_at))}</td>
        </tr>
    `).join("");
}

async function loadReports() {
    reportsMessage.textContent = "Loading analytics...";
    refreshButton.disabled = true;

    try {
        const response = await fetch("/api/dashboard/analytics", {
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        const data = await response.json();

        if (!response.ok) {
            if (response.status === 401) {
                sessionStorage.removeItem("authToken");
                sessionStorage.removeItem("user");
                window.location.href = "/";
                return;
            }

            throw new Error(data.message || "Could not load reports.");
        }

        reportData = data.analytics;

        const a = reportData;

        document.getElementById("reportTotalQuestionnaires").textContent =
            a.questionnaires.total;

        document.getElementById("reportPublished").textContent =
            a.questionnaires.published;

        document.getElementById("reportDrafts").textContent =
            a.questionnaires.drafts;

        document.getElementById("reportTotalResponses").textContent =
            a.responses.total;

        document.getElementById("reportTotalQuestions").textContent =
            a.totalQuestions;

        renderMonthlyChart(a.monthlyResponses);
        renderPerformance(a.questionnairePerformance);

        reportsMessage.textContent = "Analytics loaded successfully.";

    } catch (error) {
        console.error("Reports error:", error);
        reportsMessage.textContent = error.message;
    } finally {
        refreshButton.disabled = false;
    }
}

function exportReport() {
    if (!reportData) return;

    const rows = [
        ["Questionnaire", "Status", "Responses", "Created"],
        ...reportData.questionnairePerformance.map(item => [
            item.title,
            item.status,
            item.response_count,
            item.created_at
        ])
    ];

    const csv = rows.map(row => row.map(safeCSV).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], {
        type: "text/csv;charset=utf-8;"
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "questionnaire-performance-report.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

refreshButton.addEventListener("click", loadReports);
exportButton.addEventListener("click", exportReport);

loadReports();
