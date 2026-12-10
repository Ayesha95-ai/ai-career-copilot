import io
import os
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from google.genai import types
from pydantic import BaseModel, Field
from pypdf import PdfReader
import docx

# 1. Load environment variables from backend/.env
load_dotenv()

api_key = os.getenv("GEMINI_API_KEY")
if not api_key:
    raise RuntimeError("GEMINI_API_KEY is missing. Add it to backend/.env")

# 2. Initialize Gemini client and FastAPI app
client = genai.Client(api_key=api_key)
app = FastAPI(title="AI Career Copilot API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_available_gemini_models() -> list[str]:
    """Auto-discover available Gemini models and prioritize fast Flash models."""
    preferred = [
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-2.5-flash",
        "gemini-2.0-flash",
    ]
    discovered = []
    try:
        for m in client.models.list():
            name = getattr(m, "name", "") or ""
            short_name = name.replace("models/", "")
            if "gemini" in short_name and "embedding" not in short_name:
                discovered.append(short_name)
    except Exception as exc:
        print(f"[Model List Warning] Could not list models: {exc}")

    ordered = []
    for candidate in preferred + discovered:
        if candidate not in ordered:
            ordered.append(candidate)
    return ordered


def extract_text_from_pdf(file_bytes: bytes) -> str:
    reader = PdfReader(io.BytesIO(file_bytes))
    pages_text = []
    for page in reader.pages:
        extracted = page.extract_text() or ""
        if extracted.strip():
            pages_text.append(extracted.strip())
    return "\n\n".join(pages_text).strip()


def extract_text_from_docx(file_bytes: bytes) -> str:
    doc = docx.Document(io.BytesIO(file_bytes))
    paragraphs = [p.text.strip() for p in doc.paragraphs if p.text.strip()]

    for table in doc.tables:
        for row in table.rows:
            row_cells = [c.text.strip() for c in row.cells if c.text.strip()]
            if row_cells:
                paragraphs.append(" | ".join(row_cells))

    return "\n".join(paragraphs).strip()


def extract_pdf_with_gemini_fallback(file_bytes: bytes) -> str:
    """Fallback for scanned/image PDFs using available Gemini models."""
    models_to_try = get_available_gemini_models()
    last_error = None

    for model_name in models_to_try:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=[
                    types.Part.from_bytes(
                        data=file_bytes,
                        mime_type="application/pdf",
                    ),
                    "Extract all readable resume text cleanly, preserving headings, skills, education, and project details. Return plain text only.",
                ],
                config=types.GenerateContentConfig(temperature=0.1),
            )
            if response.text and response.text.strip():
                return response.text.strip()
        except Exception as exc:
            last_error = exc
            continue

    raise RuntimeError(f"OCR/PDF fallback failed: {last_error}")


# 3. Schemas
class AnalyzeRequest(BaseModel):
    resume_text: str = Field(
        ...,
        min_length=20,
        max_length=15000,
        description="User's resume text (20 to 15,000 characters)",
    )
    target_jobs: list[str] = Field(
        ...,
        min_length=1,
        max_length=5,
        description="1 to 5 target job roles or job descriptions to compare",
    )


class JobAnalysis(BaseModel):
    job_target: str = Field(description="The job title or role being evaluated")
    match_score: int = Field(ge=0, le=100, description="Match percentage from 0 to 100")
    matching_skills: list[str] = Field(description="Skills already present in the resume")
    missing_skills: list[str] = Field(description="Important skills needed for this role")
    resume_tips: list[str] = Field(description="Actionable improvements for this specific role")
    interview_questions: list[str] = Field(description="3 to 5 likely interview questions")


class MultiJobResponse(BaseModel):
    model_used: str = Field(description="Which Gemini model successfully handled the request")
    best_fit_role: str = Field(description="Which target role currently fits best")
    overall_summary: str = Field(description="Brief comparison across the target roles")
    results: list[JobAnalysis] = Field(description="Analysis for each requested job")


# 4. Health Route
@app.get("/")
def home():
    return {
        "status": "ok",
        "message": "AI Career Copilot backend is running!",
        "candidate_models": get_available_gemini_models()[:6],
    }


# 5. File Extraction Route (.pdf, .docx, .txt)
@app.post("/api/extract-resume")
async def extract_resume_file(file: UploadFile = File(...)):
    filename = (file.filename or "").lower()
    content = await file.read()

    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    if len(content) > 8 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File size exceeds 8 MB limit.")

    try:
        if filename.endswith(".pdf"):
            text = extract_text_from_pdf(content)
            if len(text) < 30:
                text = extract_pdf_with_gemini_fallback(content)
        elif filename.endswith(".docx"):
            text = extract_text_from_docx(content)
        elif filename.endswith(".txt"):
            text = content.decode("utf-8", errors="ignore").strip()
        else:
            raise HTTPException(
                status_code=400,
                detail="Unsupported file type. Please upload a .pdf, .docx, or .txt file.",
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not extract resume text: {exc}")

    lines = [line.strip() for line in text.splitlines() if line.strip()]
    cleaned_text = "\n".join(lines).strip()

    was_truncated = False
    if len(cleaned_text) > 15000:
        cleaned_text = cleaned_text[:15000]
        was_truncated = True

    if not cleaned_text:
        raise HTTPException(
            status_code=422,
            detail="No readable text could be extracted from this file.",
        )

    return {
        "filename": file.filename,
        "extracted_text": cleaned_text,
        "char_count": len(cleaned_text),
        "truncated": was_truncated,
    }


# 6. Multi-Job Analysis Route with Smart Fallback
@app.post("/api/analyze", response_model=MultiJobResponse)
def analyze_resume(payload: AnalyzeRequest):
    jobs_formatted = "\n".join(
        f"{idx + 1}. {job}" for idx, job in enumerate(payload.target_jobs)
    )

    prompt = f"""
You are an encouraging, honest career coach and technical recruiter.
Analyze the candidate's resume against each of the target jobs below.
Be realistic for a student/fresher—highlight real strengths, identify skill gaps clearly,
give practical resume tips, and write tailored interview questions.

CANDIDATE RESUME:
{payload.resume_text}

TARGET JOBS:
{jobs_formatted}
"""

    models_to_try = get_available_gemini_models()
    last_error = None

    for model_name in models_to_try:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=MultiJobResponse,
                    temperature=0.3,
                ),
            )

            if response.text:
                parsed = MultiJobResponse.model_validate_json(response.text)
                parsed.model_used = model_name
                return parsed

        except Exception as exc:
            last_error = exc
            print(f"[Fallback Warning] {model_name} failed: {exc}")
            continue

    raise HTTPException(
        status_code=503,
        detail=f"All models failed. Last error: {last_error}",
    )