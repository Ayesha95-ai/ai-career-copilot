const API_BASE = "http://127.0.0.1:8000";
const ANALYZE_URL = `${API_BASE}/api/analyze`;
const EXTRACT_URL = `${API_BASE}/api/extract-resume`;

const resumeInput = document.getElementById("resumeInput");
const resumeFileInput = document.getElementById("resumeFileInput");
const fileStatus = document.getElementById("fileStatus");
const jobInput = document.getElementById("jobInput");
const addJobBtn = document.getElementById("addJobBtn");
const jobTags = document.getElementById("jobTags");
const sampleBtn = document.getElementById("sampleBtn");
const clearAllBtn = document.getElementById("clearAllBtn");
const resetBtn = document.getElementById("resetBtn");
const topResetBtn = document.getElementById("topResetBtn");
const resultResetBtn = document.getElementById("resultResetBtn");
const analyzeBtn = document.getElementById("analyzeBtn");
const errorMsg = document.getElementById("errorMsg");
const emptyState = document.getElementById("emptyState");
const loader = document.getElementById("loader");
const resultsSection = document.getElementById("resultsSection");
const bestFitRole = document.getElementById("bestFitRole");
const modelBadge = document.getElementById("modelBadge");
const overallSummary = document.getElementById("overallSummary");
const jobCardsGrid = document.getElementById("jobCardsGrid");

let targetJobs = [];

function renderTags() {
  jobTags.innerHTML = "";
  targetJobs.forEach((job, index) => {
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.innerHTML = `${job} <button type="button" aria-label="Remove">&times;</button>`;
    tag.querySelector("button").addEventListener("click", () => {
      targetJobs.splice(index, 1);
      renderTags();
    });
    jobTags.appendChild(tag);
  });
}

function addJob() {
  const value = jobInput.value.trim();
  if (!value) return;
  if (targetJobs.length >= 5) {
    showError("Maximum 5 target roles allowed per evaluation.");
    return;
  }
  if (!targetJobs.includes(value)) {
    targetJobs.push(value);
    renderTags();
  }
  jobInput.value = "";
  hideError();
}

function showError(msg) {
  errorMsg.textContent = msg;
  errorMsg.classList.remove("hidden");
}

function hideError() {
  errorMsg.classList.add("hidden");
}

// Reset everything to a clean initial state
function resetWorkspace() {
  resumeInput.value = "";
  resumeFileInput.value = "";
  fileStatus.textContent = "";
  fileStatus.classList.add("hidden");

  jobInput.value = "";
  targetJobs = [];
  renderTags();

  jobCardsGrid.innerHTML = "";
  bestFitRole.textContent = "—";
  modelBadge.textContent = "model: —";
  overallSummary.textContent = "";

  hideError();
  loader.classList.add("hidden");
  resultsSection.classList.add("hidden");
  emptyState.classList.remove("hidden");
  analyzeBtn.disabled = false;
  resumeInput.focus();
}

[clearAllBtn, resetBtn, topResetBtn, resultResetBtn].forEach((btn) => {
  if (btn) btn.addEventListener("click", resetWorkspace);
});

// Handle PDF / DOCX / TXT file upload
resumeFileInput.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;

  hideError();
  fileStatus.textContent = `Extracting text from "${file.name}"...`;
  fileStatus.classList.remove("hidden");

  const formData = new FormData();
  formData.append("file", file);

  try {
    const response = await fetch(EXTRACT_URL, {
      method: "POST",
      body: formData,
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.detail || "Failed to read uploaded resume file.");
    }

    resumeInput.value = data.extracted_text;
    fileStatus.textContent = data.truncated
      ? `Loaded ${data.filename} (trimmed to 15,000 chars for fast AI analysis)`
      : `Loaded: ${data.filename} (${data.char_count} characters)`;
  } catch (err) {
    fileStatus.classList.add("hidden");
    showError(err.message || "Error extracting file text.");
  } finally {
    resumeFileInput.value = "";
  }
});

addJobBtn.addEventListener("click", addJob);
jobInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addJob();
  }
});

sampleBtn.addEventListener("click", () => {
  resumeInput.value =
    "Ayesha Parveen, BS AI student at IUB with MERN stack training from NexSkill. Built GuidedPath, Student Result Manager in Python, and Calculator. Familiar with HTML, CSS, JavaScript, React, Node.js, Express, MongoDB, and basic Python.";
  fileStatus.classList.add("hidden");
  targetJobs = [
    "MERN Stack Junior Developer",
    "Python Backend Intern",
    "Junior AI / Data Intern",
  ];
  renderTags();
  hideError();
});

analyzeBtn.addEventListener("click", async () => {
  hideError();

  if (jobInput.value.trim()) {
    addJob();
  }

  const resumeText = resumeInput.value.trim();
  if (resumeText.length < 20) {
    showError("Resume text is too short (minimum 20 characters required).");
    return;
  }
  if (resumeText.length > 15000) {
    showError("Resume text exceeds 15,000 characters. Please shorten it slightly.");
    return;
  }
  if (targetJobs.length === 0) {
    showError("Add at least 1 target role before running analysis.");
    return;
  }

  emptyState.classList.add("hidden");
  resultsSection.classList.add("hidden");
  loader.classList.remove("hidden");
  analyzeBtn.disabled = true;

  try {
    const response = await fetch(ANALYZE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resume_text: resumeText,
        target_jobs: targetJobs,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.detail || "Evaluation failed.");
    }

    renderResults(data);
  } catch (err) {
    showError(err.message || "Unable to reach backend API at 127.0.0.1:8000.");
    emptyState.classList.remove("hidden");
  } finally {
    loader.classList.add("hidden");
    analyzeBtn.disabled = false;
  }
});

function renderResults(data) {
  bestFitRole.textContent = data.best_fit_role;
  modelBadge.textContent = `model: ${data.model_used}`;
  overallSummary.textContent = data.overall_summary;

  jobCardsGrid.innerHTML = "";

  data.results.forEach((item) => {
    const isHigh = item.match_score >= 70;
    const badgeClass = isHigh ? "score-badge score-high" : "score-badge score-mid";
    const fillClass = isHigh ? "progress-fill" : "progress-fill mid";

    const matchingHtml = item.matching_skills
      .map((s) => `<span class="chip match">${s}</span>`)
      .join("");

    const missingHtml = item.missing_skills
      .map((s) => `<span class="chip miss">${s}</span>`)
      .join("");

    const tipsHtml = item.resume_tips.map((t) => `<li>${t}</li>`).join("");
    const questionsHtml = item.interview_questions
      .map((q) => `<li>${q}</li>`)
      .join("");

    const card = document.createElement("article");
    card.className = "job-card";
    card.innerHTML = `
      <div class="job-card-top">
        <h3>${item.job_target}</h3>
        <span class="${badgeClass}">${item.match_score}% Fit</span>
      </div>

      <div class="progress-track">
        <div class="${fillClass}" style="width: ${item.match_score}%"></div>
      </div>

      <div class="skills-split">
        <div>
          <div class="sub-heading">Matched Skills</div>
          <div class="chip-list">${matchingHtml || "<span>—</span>"}</div>
        </div>
        <div>
          <div class="sub-heading">Skill Gaps</div>
          <div class="chip-list">${missingHtml || "<span>None</span>"}</div>
        </div>
      </div>

      <div class="details-split">
        <div>
          <div class="sub-heading">Resume Optimization</div>
          <ul class="bullet-list">${tipsHtml}</ul>
        </div>
        <div>
          <div class="sub-heading">Interview Questions</div>
          <ul class="bullet-list">${questionsHtml}</ul>
        </div>
      </div>
    `;
    jobCardsGrid.appendChild(card);
  });

  resultsSection.classList.remove("hidden");
}