
const token = sessionStorage.getItem("authToken");

if (!token) {
  window.location.href = "login.html";
}

const form = document.getElementById("questionnaireForm");
const questionsList = document.getElementById("questionsList");
const addQuestionButton = document.getElementById("addQuestionButton");
const saveButton = document.getElementById("saveButton");
const formMessage = document.getElementById("formMessage");
const questionnaireList = document.getElementById("questionnaireList");

const questionTypes = [
  { value: "short_text", label: "Short answer" },
  { value: "long_text", label: "Long answer" },
  { value: "multiple_choice", label: "Multiple choice" },
  { value: "checkbox", label: "Checkboxes" },
  { value: "dropdown", label: "Dropdown" },
  { value: "email", label: "Email" },
  { value: "number", label: "Number" },
  { value: "date", label: "Date" },
  { value: "rating", label: "Rating" }
];

// Safely display text received from the server.
function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

// Create a new question card.
function createQuestion() {
  const card = document.createElement("div");
  card.className = "question-card";

  card.innerHTML = `
    <div class="question-card-top">
      <span class="question-number"></span>

      <button type="button" class="remove-question"
        aria-label="Remove question">
        Remove
      </button>
    </div>

    <div class="field-group">
      <label>Question</label>
      <input class="question-text" type="text"
        placeholder="Enter your question" required>
    </div>

    <div class="field-group">
      <label>Answer type</label>
      <select class="question-type">
        ${questionTypes.map(type =>
          `<option value="${type.value}">${type.label}</option>`
        ).join("")}
      </select>
    </div>

    <div class="options-area" hidden>
      <label>Answer options</label>
      <div class="options-list"></div>

      <button type="button" class="add-option-button">
        + Add option
      </button>
    </div>

    <label class="required-option">
      <input class="question-required" type="checkbox" checked>
      Make this question required
    </label>
  `;

  const typeSelect = card.querySelector(".question-type");
  const optionsArea = card.querySelector(".options-area");
  const optionsList = card.querySelector(".options-list");

  // Add an answer option.
  function addOption(value = "") {
    const option = document.createElement("div");
    option.className = "option-row";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "option-input";
    input.placeholder = "Enter an answer option";
    input.value = value;

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "remove-option";
    removeButton.textContent = "×";
    removeButton.setAttribute("aria-label", "Remove option");

    removeButton.addEventListener("click", () => {
      option.remove();
    });

    option.append(input, removeButton);
    optionsList.appendChild(option);
  }

  // Show options only for choice questions.
  function updateQuestionType() {
    const needsOptions = [
      "multiple_choice",
      "checkbox",
      "dropdown"
    ].includes(typeSelect.value);

    optionsArea.hidden = !needsOptions;

    if (needsOptions && optionsList.children.length === 0) {
      addOption();
      addOption();
    }
  }

  typeSelect.addEventListener("change", updateQuestionType);

  card.querySelector(".add-option-button").addEventListener("click", () => {
    addOption();
  });

  card.querySelector(".remove-question").addEventListener("click", () => {
    card.remove();
    updateQuestionNumbers();
  });

  questionsList.appendChild(card);

  updateQuestionType();
  updateQuestionNumbers();
}

// Update question numbering.
function updateQuestionNumbers() {
  const cards = questionsList.querySelectorAll(".question-card");

  cards.forEach((card, index) => {
    card.querySelector(".question-number").textContent =
      `Question ${index + 1}`;
  });
}

// Collect questions from the form.
function getQuestions() {
  const cards = [
    ...questionsList.querySelectorAll(".question-card")
  ];

  return cards.map(card => {
    const type = card.querySelector(".question-type").value;

    const question = {
      question_text: card.querySelector(".question-text").value.trim(),
      question_type: type,
      required: card.querySelector(".question-required").checked ? 1 : 0,
      options: []
    };

    if (["multiple_choice", "checkbox", "dropdown"].includes(type)) {
      question.options = [
        ...card.querySelectorAll(".option-input")
      ]
        .map(input => input.value.trim())
        .filter(Boolean);
    }

    return question;
  });
}

// Load all questionnaires belonging to the signed-in user.
async function loadQuestionnaires() {
  try {
    const response = await fetch("/api/questionnaires", {
      headers: {
        Authorization: `Bearer ${token}`
      }
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.message || "Could not load questionnaires."
      );
    }

    const questionnaires = data.questionnaires || [];

    if (questionnaires.length === 0) {
      questionnaireList.innerHTML = `
        <p class="empty-message">
          You have not created any questionnaires yet.
        </p>
      `;
      return;
    }

    questionnaireList.innerHTML = questionnaires.map(item => {
      const isPublished = item.status === "published";

      const publicLink = item.public_token
        ? `${window.location.origin}/form/${encodeURIComponent(item.public_token)}`
        : "";

      return `
        <article class="saved-questionnaire">

          <div>
            <h3>${escapeHTML(item.title)}</h3>

            <p>${escapeHTML(item.description || "No description")}</p>

            <small>
              ${Number(item.question_count) || 0} questions ·
              ${Number(item.response_count) || 0} responses ·
              ${isPublished ? "Published" : "Draft"}
            </small>
          </div>

          <div class="questionnaire-management">

            ${
              isPublished
                ? `
                  <div class="public-link-row">

                    <input
                      class="public-link-input"
                      type="text"
                      readonly
                      value="${escapeHTML(publicLink)}"
                      aria-label="Public questionnaire link"
                    >

                    <button
                      type="button"
                      class="secondary-button"
                      data-copy-link="${escapeHTML(publicLink)}"
                    >
                      Copy Link
                    </button>

                    <a
                      href="${escapeHTML(publicLink)}"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open questionnaire
                    </a>

                  </div>

                  <button
                    type="button"
                    class="unpublish-button"
                    data-unpublish="${Number(item.id)}"
                  >
                    Unpublish
                  </button>
                `
                : `
                  <button
                    type="button"
                    class="primary-button"
                    data-publish="${Number(item.id)}"
                  >
                    Publish and Get Link
                  </button>
                `
            }

          </div>
        </article>
      `;
    }).join("");

  } catch (error) {
    questionnaireList.innerHTML = `
      <p class="error-message">
        ${escapeHTML(error.message)}
      </p>
    `;
  }
}

// Handle Copy, Publish and Unpublish actions.
questionnaireList.addEventListener("click", async event => {
  const copyButton = event.target.closest("[data-copy-link]");
  const publishButton = event.target.closest("[data-publish]");
  const unpublishButton = event.target.closest("[data-unpublish]");

  // Copy public questionnaire link.
  if (copyButton) {
    const link = copyButton.dataset.copyLink;

    try {
      await navigator.clipboard.writeText(link);

      copyButton.textContent = "Copied!";

      setTimeout(() => {
        copyButton.textContent = "Copy Link";
      }, 1800);

    } catch (error) {
      alert("Copy failed. Please select and copy the link manually.");
    }

    return;
  }

  // Publish questionnaire.
  if (publishButton) {
    const id = publishButton.dataset.publish;

    publishButton.disabled = true;
    publishButton.textContent = "Publishing...";

    try {
      const response = await fetch(
        `/api/questionnaires/${id}/publish`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.message || "Could not publish questionnaire."
        );
      }

      await loadQuestionnaires();

    } catch (error) {
      alert(error.message);

      publishButton.disabled = false;
      publishButton.textContent = "Publish and Get Link";
    }

    return;
  }

  // Unpublish questionnaire.
  if (unpublishButton) {
    const id = unpublishButton.dataset.unpublish;

    const confirmed = confirm(
      "Unpublish this questionnaire? Its public link will stop accepting responses."
    );

    if (!confirmed) return;

    unpublishButton.disabled = true;
    unpublishButton.textContent = "Unpublishing...";

    try {
      const response = await fetch(
        `/api/questionnaires/${id}/unpublish`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.message || "Could not unpublish questionnaire."
        );
      }

      await loadQuestionnaires();

    } catch (error) {
      alert(error.message);

      unpublishButton.disabled = false;
      unpublishButton.textContent = "Unpublish";
    }
  }
});

// Add question button.
addQuestionButton.addEventListener("click", createQuestion);

// Save questionnaire.
form.addEventListener("submit", async event => {
  event.preventDefault();

  formMessage.textContent = "";
  formMessage.className = "";

  const questions = getQuestions();

  if (questions.length === 0) {
    formMessage.textContent =
      "Please add at least one question.";
    formMessage.className = "error-message";
    return;
  }

  if (questions.some(question => !question.question_text)) {
    formMessage.textContent =
      "Please enter text for every question.";
    formMessage.className = "error-message";
    return;
  }

  const invalidOptions = questions.some(question =>
    ["multiple_choice", "checkbox", "dropdown"].includes(
      question.question_type
    ) && question.options.length < 2
  );

  if (invalidOptions) {
    formMessage.textContent =
      "Each choice question needs at least two answer options.";
    formMessage.className = "error-message";
    return;
  }

  const payload = {
    title: document.getElementById("title").value.trim(),
    description: document.getElementById("description").value.trim(),
    questions
  };

  if (!payload.title) {
    formMessage.textContent = "Please enter a questionnaire title.";
    formMessage.className = "error-message";
    return;
  }

  saveButton.disabled = true;
  saveButton.textContent = "Saving...";

  try {
    const response = await fetch("/api/questionnaires", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.message || "Could not save questionnaire."
      );
    }

    formMessage.textContent =
      "Questionnaire saved successfully. You can now publish it below.";

    formMessage.className = "success-message";

    form.reset();
    questionsList.innerHTML = "";

    createQuestion();

    await loadQuestionnaires();

  } catch (error) {
    formMessage.textContent = error.message;
    formMessage.className = "error-message";

  } finally {
    saveButton.disabled = false;
    saveButton.textContent = "Save questionnaire";
  }
});

// Start with one question and load saved questionnaires.
createQuestion();
loadQuestionnaires();
