
const questionnaireContainer = document.getElementById("responseQuestionnaires");
const responseDetails = document.getElementById("responseDetails");
const participantResponses = document.getElementById("participantResponses");
const responsesMessage = document.getElementById("responsesMessage");
const exportButton = document.getElementById("exportResponsesButton");

let selectedQuestionnaire = null;
let currentResponses = [];

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

function getAuthHeaders() {
  const token = sessionStorage.getItem("authToken");

  if (!token) {
    window.location.href = "/login.html";
    throw new Error("Please log in again.");
  }

  return {
    Authorization: `Bearer ${token}`
  };
}

async function apiRequest(url) {
  const response = await fetch(url, {
    headers: getAuthHeaders()
  });

  const data = await response.json();

  if (response.status === 401 || response.status === 403) {
    sessionStorage.removeItem("authToken");
    sessionStorage.removeItem("user");
    window.location.href = "/login.html";
    throw new Error("Your session has expired. Please log in again.");
  }

  if (!response.ok) {
    throw new Error(data.message || "Something went wrong.");
  }

  return data;
}

// Format SQLite dates clearly.
function formatDate(dateValue) {
  if (!dateValue) return "Date unavailable";

  const normalized = String(dateValue).replace(" ", "T");
  const date = new Date(
    /(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized)
      ? normalized
      : `${normalized}Z`
  );

  if (Number.isNaN(date.getTime())) {
    return String(dateValue);
  }

  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatCSVDate(dateValue) {
  if (!dateValue) return "";

  const normalized = String(dateValue).replace(" ", "T");
  const date = new Date(
    /(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized)
      ? normalized
      : `${normalized}Z`
  );

  if (Number.isNaN(date.getTime())) return String(dateValue);

  return date.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

// Load questionnaires.
async function loadResponseQuestionnaires() {
  try {
    const data = await apiRequest("/api/responses/questionnaires");
    const questionnaires = data.questionnaires || [];

    if (questionnaires.length === 0) {
      questionnaireContainer.innerHTML = `
        <div class="no-responses">
          <h3>No questionnaires yet</h3>
          <p>Create a questionnaire to start collecting responses.</p>
        </div>
      `;
      return;
    }

    questionnaireContainer.innerHTML = questionnaires.map(questionnaire => `
      <article class="response-questionnaire-card">
        <div>
          <h3>${escapeHTML(questionnaire.title)}</h3>
          <p>${escapeHTML(questionnaire.description || "No description")}</p>
          <span>${Number(questionnaire.response_count)} submissions</span>
        </div>

        <button
          type="button"
          class="view-responses-button"
          data-questionnaire-id="${Number(questionnaire.id)}"
          data-questionnaire-title="${escapeHTML(questionnaire.title)}"
        >
          View responses
        </button>
      </article>
    `).join("");

  } catch (error) {
    questionnaireContainer.innerHTML = `
      <p class="error-message">${escapeHTML(error.message)}</p>
    `;
  }
}

// Display all answers belonging to one participant submission.
function renderParticipantResponse(response, index) {
  const answers = response.answers || [];

  return `
    <article class="participant-response-card">
      <div class="participant-response-heading">
        <div>
          <span class="participant-number">SUBMISSION ${index + 1}</span>

          <h3>
            ${escapeHTML(response.participant_name || "Anonymous participant")}
          </h3>

          <p>
            <strong>Email:</strong>
            ${escapeHTML(response.participant_email || "Not provided")}
          </p>

          <p>
            <strong>Submitted:</strong>
            ${escapeHTML(formatDate(response.submitted_at))}
          </p>
        </div>
      </div>

      <div class="participant-answers">
        <h4>Participant's answers (${answers.length})</h4>

        ${
          answers.length
            ? answers.map((answer, answerIndex) => `
                <div class="participant-answer-item">
                  <span class="answer-number">QUESTION ${answerIndex + 1}</span>

                  <p class="answer-question">
                    ${escapeHTML(answer.question_text)}
                  </p>

                  <div class="answer-value">
                    ${escapeHTML(answer.answer_text || "No answer provided")}
                  </div>
                </div>
              `).join("")
            : "<p>No answers were recorded.</p>"
        }
      </div>
    </article>
  `;
}

// Load submissions for one questionnaire.
async function loadQuestionnaireResponses(id, title) {
  selectedQuestionnaire = { id, title };

  responseDetails.hidden = false;

  document.getElementById("selectedQuestionnaireTitle").textContent = title;
  document.getElementById("selectedQuestionnaireCount").textContent =
    "Loading submissions...";

  participantResponses.innerHTML = "<p>Loading submissions...</p>";
  exportButton.disabled = true;

  try {
    const data = await apiRequest(`/api/responses/questionnaires/${id}`);

    currentResponses = data.responses || [];

    document.getElementById("selectedQuestionnaireCount").textContent =
      `${currentResponses.length} participant submissions`;

    if (currentResponses.length === 0) {
      participantResponses.innerHTML = `
        <div class="no-responses">
          <h3>No responses yet</h3>
          <p>Participant submissions will appear here when someone completes this questionnaire.</p>
        </div>
      `;
      return;
    }

    participantResponses.innerHTML = currentResponses
      .map(renderParticipantResponse)
      .join("");

    exportButton.disabled = false;

  } catch (error) {
    participantResponses.innerHTML = `
      <p class="error-message">${escapeHTML(error.message)}</p>
    `;
  }
}

// Export submissions to CSV.
function exportResponses() {
  if (!selectedQuestionnaire || currentResponses.length === 0) {
    return;
  }

  const rows = [
    [
      "Participant",
      "Name",
      "Email",
      "Submitted At",
      "Question",
      "Answer"
    ]
  ];

  currentResponses.forEach((response, index) => {
    const answers = response.answers || [];

    if (answers.length === 0) {
      rows.push([
        index + 1,
        response.participant_name || "",
        response.participant_email || "",
        formatCSVDate(response.submitted_at),
        "",
        ""
      ]);
      return;
    }

    answers.forEach(answer => {
      rows.push([
        index + 1,
        response.participant_name || "",
        response.participant_email || "",
        formatCSVDate(response.submitted_at),
        answer.question_text || "",
        answer.answer_text || ""
      ]);
    });
  });

  const csv = rows.map(row =>
    row.map(value =>
      `"${String(value ?? "").replace(/"/g, '""')}"`
    ).join(",")
  ).join("\r\n");

  const blob = new Blob(["\uFEFF" + csv], {
    type: "text/csv;charset=utf-8;"
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download =
    `questionnaire-${selectedQuestionnaire.id}-responses.csv`;

  document.body.appendChild(link);
  link.click();
  link.remove();

  URL.revokeObjectURL(url);
}

// Questionnaire selection.
questionnaireContainer.addEventListener("click", event => {
  const button = event.target.closest(".view-responses-button");

  if (!button) return;

  loadQuestionnaireResponses(
    button.dataset.questionnaireId,
    button.dataset.questionnaireTitle
  );
});

exportButton.addEventListener("click", exportResponses);

// Start.
loadResponseQuestionnaires();
