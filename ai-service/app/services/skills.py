from __future__ import annotations

import re
from dataclasses import dataclass, field
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

SKILL_ALIASES: dict[str, list[str]] = {
    "Python": ["python", "python3"],
    "TypeScript": ["typescript", "ts"],
    "JavaScript": ["javascript", "js", "ecmascript"],
    "Java": ["java"],
    "Go": ["golang", "go"],
    "SQL": ["sql", "mysql", "sqlite"],
    "PostgreSQL": ["postgresql", "postgres", "pgvector"],
    "React": ["react", "react.js", "reactjs"],
    "Next.js": ["next.js", "nextjs"],
    "Node.js": ["node.js", "nodejs", "express", "express.js"],
    "FastAPI": ["fastapi"],
    "Django": ["django"],
    "Flask": ["flask"],
    "LangChain": ["langchain"],
    "LangGraph": ["langgraph"],
    "RAG": ["rag", "retrieval augmented generation", "retrieval-augmented generation"],
    "LLMs": ["llm", "llms", "large language models", "openai", "gemini", "gpt-4o"],
    "Docker": ["docker", "containerization", "containers"],
    "Kubernetes": ["kubernetes", "k8s"],
    "AWS": ["aws", "amazon web services"],
    "GCP": ["gcp", "google cloud"],
    "Azure": ["azure"],
    "Tailwind CSS": ["tailwind", "tailwind css", "tailwindcss"],
    "CI/CD": ["ci/cd", "github actions", "gitlab ci"],
    "PyTorch": ["pytorch", "torch"],
    "TensorFlow": ["tensorflow", "keras"],
    "Scikit-learn": ["scikit-learn", "sklearn"],
    "REST APIs": ["rest api", "rest apis", "restful"],
    "GraphQL": ["graphql"],
    "Redis": ["redis"],
    "Machine Learning": ["machine learning", "ml"],
    "NLP": ["nlp", "natural language processing"],
    "Testing": ["pytest", "vitest", "jest", "unit testing", "tdd"],
    "Compliance": ["compliance", "gdpr", "soc 2", "iso 27001"],
    "Agile": ["agile", "scrum", "jira"],
}

RELATED_SKILLS: dict[str, set[str]] = {
    "LangGraph": {"LangChain", "LLMs"},
    "LangChain": {"LangGraph", "RAG", "LLMs"},
    "RAG": {"PostgreSQL", "LangChain", "LLMs"},
    "PostgreSQL": {"SQL"},
    "SQL": {"PostgreSQL"},
    "FastAPI": {"Python", "REST APIs", "Django", "Flask"},
    "Next.js": {"React", "TypeScript"},
    "React": {"Next.js", "TypeScript", "JavaScript"},
    "TypeScript": {"JavaScript", "Node.js"},
    "JavaScript": {"TypeScript"},
    "Kubernetes": {"Docker"},
    "AWS": {"GCP", "Azure"},
    "GCP": {"AWS", "Azure"},
}

_ALIAS_MAP: dict[str, str] = {
    alias: canonical
    for canonical, aliases in SKILL_ALIASES.items()
    for alias in aliases
}
_ALIAS_MAP.update({canonical.lower(): canonical for canonical in SKILL_ALIASES})

_SAFE_TWO_CHAR = {"ml", "js", "go"}
_SCAN_TERMS = sorted(
    (term for term in _ALIAS_MAP if len(term) > 2 or term in _SAFE_TWO_CHAR),
    key=len,
    reverse=True,
)
_SCAN_RE = re.compile(
    r"(?<![A-Za-z0-9+#])(" + "|".join(re.escape(t) for t in _SCAN_TERMS) + r")(?![A-Za-z0-9+#])",
    re.IGNORECASE,
)


def normalize_skill(skill: str) -> str:
    return _ALIAS_MAP.get(skill.strip().lower(), skill.strip())


def normalize_skills(skills: list[str]) -> list[str]:
    dedup: dict[str, None] = {}
    for item in skills:
        cleaned = item.strip()
        if cleaned:
            dedup.setdefault(normalize_skill(cleaned), None)
    return list(dedup)


def extract_skills_from_text(text: str) -> list[str]:
    clean = re.sub(r"\S+@\S+", " ", re.sub(r"https?://\S+", " ", text))
    found = {_ALIAS_MAP[m.group(1).lower()] for m in _SCAN_RE.finditer(clean)}
    return sorted(found)


@dataclass
class SkillComparison:
    matched: list[str] = field(default_factory=list)
    partial: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    coverage: float = 0.0


def match_skills(candidate_skills: list[str], required_skills: list[str]) -> SkillComparison:
    cand_set = set(normalize_skills(candidate_skills))
    req_list = normalize_skills(required_skills)
    out = SkillComparison()
    credit = 0.0
    for req in req_list:
        if req in cand_set:
            out.matched.append(req)
            credit += 1.0
        elif RELATED_SKILLS.get(req, set()) & cand_set:
            out.partial.append(req)
            credit += 0.5
        else:
            out.missing.append(req)
    out.coverage = credit / len(req_list) if req_list else 1.0
    return out


def semantic_similarity(job_text: str, resume_text: str) -> float:
    try:
        matrix = TfidfVectorizer(stop_words="english", ngram_range=(1, 2)).fit_transform(
            [job_text, resume_text]
        )
        return float(cosine_similarity(matrix[0:1], matrix[1:2])[0, 0])
    except ValueError:
        return 0.0


def evaluate_ats_formatting(resume_text: str) -> list[dict[str, object]]:
    low = resume_text.lower()
    has_sections = sum(
        1
        for section in ("experience", "skills", "education", "projects", "summary")
        if re.search(rf"\b{section}\b", low)
    )
    has_email = bool(re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", resume_text))
    has_metrics = bool(re.search(r"\b\d+(?:\.\d+)?%|\$\d+|\b\d+\s*\+?\s*(?:years?|yrs?|x)\b", low))
    length_ok = 250 <= len(resume_text) <= 20_000

    return [
        {
            "check": "Standard ATS section headers",
            "passed": has_sections >= 2,
            "detail": f"Detected {has_sections} canonical resume section headings.",
        },
        {
            "check": "Parseable contact identifier",
            "passed": has_email,
            "detail": "Email address parsed from text layer." if has_email else "No parseable email found in text layer.",
        },
        {
            "check": "Quantified impact & tenure signals",
            "passed": has_metrics,
            "detail": "Contains measurable percentages, metrics, or tenure figures." if has_metrics else "Consider adding quantified project outcomes.",
        },
        {
            "check": "Clean text-layer density",
            "passed": length_ok,
            "detail": f"{len(resume_text)} characters extracted cleanly.",
        },
    ]
