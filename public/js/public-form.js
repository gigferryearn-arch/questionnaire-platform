
const publicForm = document.getElementById("publicForm");

const tokenParts = window.location.pathname.split("/");
const publicToken = tokenParts[tokenParts.length - 1];

let currentQuestions = [];

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

function isValidGmail(email) {
  const value = String(email || "").trim();

  return /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@gmail\.com$/i.test(value) &&
    !value.includes("..") &&
    !value.startsWith(".") &&
    !value.toLowerCase().startsWith("gmail.com");
}

// Render one question. Every question is compulsory.
function renderQuestion(question, index) {
  const questionHeading = `
    <div class="field-group">
      <div class="participant-question-title">
        ${index + 1}. ${escapeHTML(question.question_text)}
        <span aria-label="required">*</span>
      </div>
  `;

  let input = "";

  if (question.question_type === "long_text") {
    input = `
      <textarea
        class="participant-answer"
        data-question-id="${question.id}"
        rows="4"
        required
      ></textarea>
    `;

  } else if (
    question.question_type === "multiple_choice" ||
    question.question_type === "checkbox"
  ) {
    const type = question.question_type === "checkbox"
      ? "checkbox"
      : "radio";

    input = (question.options || []).map((option, optionIndex) => `
      <label class="participant-choice">
        <input
          type="${type}"
          name="question-${question.id}"
          value="${escapeHTML(option)}"
          ${type === "radio" && optionIndex === 0 ? "required" : ""}
        >
        <span>${escapeHTML(option)}</span>
      </label>
    `).join("");

  } else if (question.question_type === "dropdown") {
    input = `
      <select
        class="participant-answer"
        data-question-id="${question.id}"
        required
      >
        <option value="">Choose an answer</option>
        ${(question.options || []).map(option => `
          <option value="${escapeHTML(option)}">
            ${escapeHTML(option)}
          </option>
        `).join("")}
      </select>
    `;

  } else {
    const types = {
      short_text: "text",
      email: "email",
      number: "number",
      date: "date",
      rating: "number"
    };

    const inputType = types[question.question_type] || "text";

    const ratingAttributes = question.question_type === "rating"
      ? 'min="1" max="5" step="1" placeholder="Rate from 1 to 5"'
      : "";

    input = `
      <input
        class="participant-answer"
        type="${inputType}"
        data-question-id="${question.id}"
        ${ratingAttributes}
        required
      >
    `;
  }

  return `${questionHeading}${input}</div>`;
}

// Load the published questionnaire.
async function loadPublicQuestionnaire() {
  try {
    if (!publicToken) {
      throw new Error("Invalid questionnaire link.");
    }

    const response = await fetch(
      `/api/questionnaires/public/${encodeURIComponent(publicToken)}`
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Questionnaire not available.");
    }

    const questionnaire = data.questionnaire;

    if (!questionnaire) {
      throw new Error("Questionnaire information was not returned.");
    }

    currentQuestions = questionnaire.questions || [];

    if (currentQuestions.length === 0) {
      throw new Error("This questionnaire does not have any questions yet.");
    }

    publicForm.innerHTML = `
      <header class="questionnaire-header">
        <h1>${escapeHTML(questionnaire.title)}</h1>
        <p>${escapeHTML(questionnaire.description || "")}</p>
      </header>

      <form id="participantForm" novalidate>

        <div class="field-group">
          <label for="participantName">
            Your full name <span aria-label="required">*</span>
          </label>

          <input
            id="participantName"
            type="text"
            autocomplete="name"
            maxlength="120"
            placeholder="Enter your full name"
            required
          >
        </div>

        <div class="field-group">
          <label for="participantEmail">
            Your Gmail address <span aria-label="required">*</span>
          </label>

          <input
            id="participantEmail"
            type="email"
            autocomplete="email"
            maxlength="254"
            placeholder="example@gmail.com"
            required
          >

          <small>Only valid Gmail addresses ending in @gmail.com are accepted.</small>
        </div>

        <div id="participantQuestions">
          ${currentQuestions.map((question, index) =>
            renderQuestion(question, index)
          ).join("")}
        </div>

        <button
          type="submit"
          class="primary-button"
          id="submitResponse"
        >
          Submit answers
        </button>

        <p id="submissionMessage" role="status"></p>
      </form>
    `;

    document.getElementById("participantForm")
      .addEventListener("submit", submitAnswers);

  } catch (error) {
    publicForm.innerHTML = `
      <h1>Questionnaire unavailable</h1>
      <p>${escapeHTML(error.message)}</p>
    `;
  }
}

// Collect and submit participant answers.
async function submitAnswers(event) {
  event.preventDefault();

  const form = event.currentTarget;
  const message = document.getElementById("submissionMessage");
  const submitButton = document.getElementById("submitResponse");

  message.textContent = "";
  message.className = "";

  const participantName = document
    .getElementById("participantName")
    .value.trim();

  const participantEmail = document
    .getElementById("participantEmail")
    .value.trim()
    .toLowerCase();

  if (!participantName) {
    message.textContent = "Please enter your full name.";
    message.className = "error-message";
    document.getElementById("participantName").focus();
    return;
  }

  if (participantName.length > 120) {
    message.textContent = "Your name must not exceed 120 characters.";
    message.className = "error-message";
    return;
  }

  if (!isValidGmail(participantEmail)) {
    message.textContent = "Please enter a valid Gmail address ending in @gmail.com.";
    message.className = "error-message";
    document.getElementById("participantEmail").focus();
    return;
  }

  const answers = [];

  for (const question of currentQuestions) {
    let answer;

    if (question.question_type === "multiple_choice") {
      const selected = form.querySelector(
        `input[name="question-${question.id}"]:checked`
      );

      answer = selected ? selected.value : "";

    } else if (question.question_type === "checkbox") {
      answer = [
        ...form.querySelectorAll(
          `input[name="question-${question.id}"]:checked`
        )
      ].map(input => input.value);

    } else {
      const input = form.querySelector(
        `[data-question-id="${question.id}"].participant-answer`
      );

      answer = input ? input.value.trim() : "";
    }

    const empty = answer === "" ||
      (Array.isArray(answer) && answer.length === 0);

    if (empty) {
      message.textContent = `Please answer: ${question.question_text}`;
      message.className = "error-message";

      const firstInput = form.querySelector(
        `input[name="question-${question.id}"], [data-question-id="${question.id}"]`
      );

      if (firstInput) firstInput.focus();
      return;
    }

    if (
      question.question_type === "rating" &&
      (
        !Number.isInteger(Number(answer)) ||
        Number(answer) < 1 ||
        Number(answer) > 5
      )
    ) {
      message.textContent = "Please enter a rating between 1 and 5.";
      message.className = "error-message";
      return;
    }

    if (
      question.question_type === "number" &&
      !Number.isFinite(Number(answer))
    ) {
      message.textContent = `Please enter a valid number for: ${question.question_text}`;
      message.className = "error-message";
      return;
    }

    if (
      question.question_type === "email" &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer)
    ) {
      message.textContent = `Please enter a valid email for: ${question.question_text}`;
      message.className = "error-message";
      return;
    }

    if (
      question.question_type === "multiple_choice" ||
      question.question_type === "dropdown"
    ) {
      if (!(question.options || []).includes(answer)) {
        message.textContent = "Please select a valid option.";
        message.className = "error-message";
        return;
      }
    }

    if (question.question_type === "checkbox") {
      if (
        !answer.every(option => (question.options || []).includes(option))
      ) {
        message.textContent = "Please select valid options.";
        message.className = "error-message";
        return;
      }
    }

    answers.push({
      question_id: question.id,
      answer
    });
  }

  submitButton.disabled = true;
  submitButton.textContent = "Submitting...";

  try {
    const response = await fetch(
      `/api/questionnaires/public/${encodeURIComponent(publicToken)}/responses`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          participant_name: participantName,
          participant_email: participantEmail,
          answers
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Could not submit your answers.");
    }

    publicForm.innerHTML = `
      <div class="submission-success">
        <h1>Thank you!</h1>
        <p>Your response has been submitted successfully.</p>
      </div>
    `;

  } catch (error) {
    message.textContent = error.message;
    message.className = "error-message";

    submitButton.disabled = false;
    submitButton.textContent = "Submit answers";
  }
}

loadPublicQuestionnaire();
