from __future__ import annotations

import re
from dataclasses import dataclass, field
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

# Canonical skill -> aliases. Existing canonical names are stable; new
# skills span software, data/ML, product, design, sales/marketing,
# support, finance and operations/HR. Short or ambiguous words are
# deliberately NOT bare aliases (e.g. "go", "swift", "sketch", "tally",
# "lean", "r"): they need a qualifying phrase ("golang", "swiftui",
# "sketch app", "tally erp", "lean methodology", "r programming") so
# ordinary prose does not produce false-positive skills. Aliases of
# length <= 2 are never scanned from free text (see _SAFE_TWO_CHAR),
# though normalize_skill still resolves them.
SKILL_ALIASES: dict[str, list[str]] = {
    # --- Software engineering (existing canonicals first) ---
    "Python": ["python", "python3"],
    "TypeScript": ["typescript", "ts"],
    "JavaScript": ["javascript", "js", "ecmascript"],
    "Java": ["java"],
    "Go": ["golang", "go"],
    "SQL": ["sql", "mysql", "sqlite"],
    "PostgreSQL": ["postgresql", "postgres", "pgvector"],
    "React": ["react", "react.js", "reactjs"],
    "Next.js": ["next.js", "nextjs"],
    "Node.js": ["node.js", "nodejs", "express.js"],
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
    # --- More software / platforms ---
    "C++": ["c++"],
    "C#": ["c#", "c sharp"],
    ".NET": [".net", "dotnet", "asp.net", "asp.net core"],
    "PHP": ["php", "laravel"],
    "Ruby": ["ruby", "ruby on rails"],
    "Rust": ["rust", "rustlang"],
    "Swift": ["swiftui", "swift programming", "swift language"],
    "Kotlin": ["kotlin"],
    "Scala": ["scala"],
    "Dart": ["flutter", "dart programming"],
    "HTML": ["html", "html5"],
    "CSS": ["css", "css3", "sass", "scss"],
    "Vue.js": ["vue.js", "vuejs", "vue", "nuxt", "nuxt.js"],
    "Angular": ["angular", "angularjs"],
    "Svelte": ["sveltekit", "svelte framework"],
    "React Native": ["react native"],
    "Redux": ["redux", "redux toolkit"],
    "NestJS": ["nestjs", "nest.js"],
    "Spring Boot": ["spring boot", "spring framework"],
    "WordPress": ["wordpress"],
    "Shopify": ["shopify"],
    "Android Development": ["android development", "android sdk", "android studio"],
    "iOS Development": ["ios development", "ios sdk", "xcode"],
    "MongoDB": ["mongodb", "mongo"],
    "Cassandra": ["cassandra", "apache cassandra"],
    "DynamoDB": ["dynamodb"],
    "Firestore": ["firestore", "firebase"],
    "MariaDB": ["mariadb"],
    "SQL Server": ["sql server", "microsoft sql server", "mssql"],
    "Elasticsearch": ["elasticsearch", "opensearch"],
    "Apache Kafka": ["kafka", "apache kafka"],
    "RabbitMQ": ["rabbitmq"],
    "Celery": ["celery"],
    "gRPC": ["grpc"],
    "WebSockets": ["websocket", "websockets", "socket.io"],
    "Webhooks": ["webhook", "webhooks"],
    "OpenAPI": ["openapi", "swagger"],
    "API Design": ["api design", "api development"],
    "Microservices": ["microservices", "microservice architecture"],
    "System Design": ["system design", "distributed systems"],
    "Git": ["git", "version control"],
    "GitHub": ["github"],
    "GitLab": ["gitlab"],
    "Linux": ["linux", "ubuntu", "unix"],
    "Bash": ["bash", "shell scripting", "bash scripting"],
    "Terraform": ["terraform"],
    "Ansible": ["ansible"],
    "Jenkins": ["jenkins"],
    "Prometheus": ["prometheus"],
    "Grafana": ["grafana"],
    "Nginx": ["nginx"],
    "Infrastructure as Code": ["infrastructure as code", "iac"],
    "Serverless": ["serverless", "aws lambda", "lambda functions"],
    "Cloud Architecture": ["cloud architecture", "cloud infrastructure"],
    "Site Reliability Engineering": ["site reliability", "sre"],
    "Observability": ["observability", "monitoring and alerting"],
    "OAuth": ["oauth", "oauth2"],
    "JWT": ["jwt", "json web token", "json web tokens"],
    "Cybersecurity": ["cybersecurity", "cyber security", "information security"],
    "Penetration Testing": ["penetration testing", "pen testing", "ethical hacking"],
    "Network Security": ["network security"],
    "Identity and Access Management": ["identity and access management"],
    "Quality Assurance": ["quality assurance", "qa testing", "qa"],
    "Manual Testing": ["manual testing"],
    "Automation Testing": ["automation testing", "test automation"],
    "Selenium": ["selenium"],
    "Cypress": ["cypress"],
    "Playwright": ["playwright"],
    "Postman": ["postman"],
    "Load Testing": ["load testing", "performance testing", "jmeter"],
    # --- Data / ML / AI ---
    "R": ["r programming", "r language", "rstudio"],
    "Pandas": ["pandas"],
    "NumPy": ["numpy"],
    "Data Analysis": ["data analysis", "data analytics"],
    "Data Engineering": ["data engineering"],
    "Data Modeling": ["data modeling", "data modelling"],
    "Data Pipelines": ["data pipeline", "data pipelines"],
    "ETL": ["etl", "extract transform load"],
    "Data Warehousing": ["data warehouse", "data warehousing"],
    "Snowflake": ["snowflake"],
    "BigQuery": ["bigquery"],
    "Apache Spark": ["apache spark", "pyspark"],
    "Hadoop": ["hadoop"],
    "Airflow": ["airflow", "apache airflow"],
    "dbt": ["dbt", "data build tool"],
    "Tableau": ["tableau"],
    "Power BI": ["power bi", "powerbi"],
    "Business Intelligence": ["business intelligence"],
    "Microsoft Excel": ["excel", "microsoft excel", "ms excel", "advanced excel"],
    "Data Visualization": ["data visualization", "data visualisation"],
    "Statistics": ["statistical analysis", "statistics"],
    "A/B Testing": ["a/b testing", "ab testing", "a/b tests"],
    "Deep Learning": ["deep learning", "neural networks", "neural network"],
    "Computer Vision": ["computer vision", "opencv", "image recognition"],
    "Generative AI": ["generative ai", "genai", "gen ai"],
    "Artificial Intelligence": ["artificial intelligence"],
    "Prompt Engineering": ["prompt engineering"],
    "Fine-tuning": ["fine-tuning", "fine tuning", "llm fine-tuning"],
    "Hugging Face": ["hugging face", "huggingface", "transformer models"],
    "Vector Databases": [
        "vector database", "vector databases", "pinecone", "weaviate", "qdrant",
    ],
    "Embeddings": ["embeddings", "embedding models", "text embeddings"],
    "Semantic Search": ["semantic search"],
    "Recommendation Systems": ["recommendation system", "recommendation systems", "recommender systems"],
    "Time Series Analysis": ["time series analysis", "time series forecasting"],
    "Reinforcement Learning": ["reinforcement learning"],
    "Speech Recognition": ["speech recognition", "speech-to-text"],
    "OCR": ["ocr", "optical character recognition"],
    "MLOps": ["mlops", "ml ops", "model deployment"],
    "Google Analytics": ["google analytics", "ga4"],
    "Amplitude": ["amplitude analytics"],
    "Mixpanel": ["mixpanel"],
    # --- Product / project ---
    "Product Management": ["product management", "product manager"],
    "Product Strategy": ["product strategy"],
    "Roadmapping": ["roadmapping", "product roadmap", "product roadmaps"],
    "User Research": ["user research"],
    "Wireframing": ["wireframing", "wireframes"],
    "Prototyping": ["prototyping", "interactive prototypes"],
    "Stakeholder Management": ["stakeholder management"],
    "Requirements Gathering": ["requirements gathering", "requirement gathering"],
    "User Stories": ["user stories", "user story"],
    "Product Analytics": ["product analytics"],
    "Go-to-Market": ["go-to-market", "go to market strategy", "gtm strategy"],
    "OKRs": ["okrs", "objectives and key results"],
    "Project Management": ["project management", "project manager"],
    "Program Management": ["program management", "programme management"],
    "Risk Management": ["risk management"],
    "Process Improvement": ["process improvement", "process optimization", "process optimisation"],
    # --- Design ---
    "UI Design": ["ui design", "user interface design"],
    "UX Design": ["ux design", "user experience design", "ui/ux"],
    "UX Research": ["ux research", "usability testing"],
    "Figma": ["figma"],
    "Adobe Photoshop": ["photoshop", "adobe photoshop"],
    "Adobe Illustrator": ["adobe illustrator"],
    "Adobe XD": ["adobe xd"],
    "Sketch": ["sketch app"],
    "Design Systems": ["design system", "design systems"],
    "Interaction Design": ["interaction design"],
    "Visual Design": ["visual design"],
    "Graphic Design": ["graphic design"],
    "Motion Design": ["motion design", "motion graphics"],
    "Web Design": ["web design"],
    "Typography": ["typography"],
    "Canva": ["canva"],
    "Accessibility": ["accessibility", "wcag", "a11y", "web accessibility"],
    # --- Sales / marketing ---
    "B2B Sales": ["b2b sales", "b2b"],
    "B2C Sales": ["b2c sales", "b2c"],
    "Lead Generation": ["lead generation", "lead gen"],
    "Cold Calling": ["cold calling", "cold outreach"],
    "CRM": ["crm", "customer relationship management"],
    "Salesforce": ["salesforce"],
    "HubSpot": ["hubspot"],
    "Account Management": ["account management", "key account management"],
    "Business Development": ["business development"],
    "Negotiation": ["negotiation", "contract negotiation"],
    "Pipeline Management": ["pipeline management", "sales pipeline"],
    "Sales Forecasting": ["sales forecasting"],
    "Customer Success": ["customer success"],
    "SEO": ["seo", "search engine optimization", "search engine optimisation"],
    "SEM": ["sem", "search engine marketing"],
    "Pay-Per-Click": ["ppc", "pay-per-click", "pay per click"],
    "Google Ads": ["google ads", "google adwords"],
    "Meta Ads": ["meta ads", "facebook ads", "instagram ads"],
    "Content Marketing": ["content marketing", "content strategy"],
    "Email Marketing": ["email marketing", "email campaigns"],
    "Social Media Marketing": ["social media marketing", "social media management"],
    "Brand Strategy": ["brand strategy", "branding", "brand management"],
    "Market Research": ["market research"],
    "Copywriting": ["copywriting", "copywriter"],
    "Marketing Automation": ["marketing automation"],
    "Demand Generation": ["demand generation"],
    "Product Marketing": ["product marketing"],
    "Public Relations": ["public relations", "media relations"],
    "Affiliate Marketing": ["affiliate marketing"],
    "Influencer Marketing": ["influencer marketing"],
    # --- Customer support ---
    "Customer Support": ["customer support", "customer service"],
    "Technical Support": ["technical support", "tech support"],
    "Help Desk": ["help desk", "helpdesk", "it support"],
    "Zendesk": ["zendesk"],
    "Intercom": ["intercom"],
    "Freshdesk": ["freshdesk"],
    "Live Chat Support": ["live chat support", "chat support"],
    "SLA Management": ["sla", "service level agreement", "service level agreements"],
    "Customer Satisfaction": ["customer satisfaction", "csat"],
    "Troubleshooting": ["troubleshooting"],
    "Call Center Operations": ["call center", "call centre", "contact center"],
    # --- Finance / accounting ---
    "Financial Modeling": ["financial modeling", "financial modelling"],
    "Financial Analysis": ["financial analysis"],
    "Financial Reporting": ["financial reporting"],
    "Accounting": ["accounting", "accountant"],
    "Bookkeeping": ["bookkeeping"],
    "QuickBooks": ["quickbooks"],
    "Tally": ["tally erp", "tally prime"],
    "SAP": ["sap", "sap erp", "sap s/4hana"],
    "Budgeting": ["budgeting", "budget management"],
    "Forecasting": ["financial forecasting", "revenue forecasting"],
    "Auditing": ["auditing", "internal audit", "external audit"],
    "Taxation": ["taxation", "tax compliance", "gst", "goods and services tax", "income tax"],
    "Payroll": ["payroll"],
    "Accounts Payable": ["accounts payable"],
    "Accounts Receivable": ["accounts receivable"],
    "Investment Analysis": ["investment analysis"],
    "Valuation": ["business valuation", "company valuation", "dcf valuation"],
    "Microsoft PowerPoint": ["powerpoint", "microsoft powerpoint"],
    # --- Operations / HR ---
    "Recruitment": ["recruitment", "recruiting", "talent acquisition"],
    "Candidate Sourcing": ["candidate sourcing", "sourcing candidates"],
    "Employee Onboarding": ["employee onboarding", "onboarding"],
    "Human Resources": ["human resources", "hr operations"],
    "Performance Management": ["performance management", "performance reviews"],
    "Employee Relations": ["employee relations"],
    "Compensation and Benefits": ["compensation and benefits", "compensation & benefits"],
    "HRIS": ["hris"],
    "Workday": ["workday hcm", "workday hris", "workday financials"],
    "BambooHR": ["bamboohr"],
    "Applicant Tracking Systems": ["applicant tracking system", "applicant tracking systems", "ats"],
    "Training and Development": ["training and development", "learning and development", "l&d"],
    "Succession Planning": ["succession planning"],
    "Workforce Planning": ["workforce planning", "manpower planning"],
    "Supply Chain Management": ["supply chain", "supply chain management"],
    "Logistics": ["logistics"],
    "Inventory Management": ["inventory management", "inventory control"],
    "Procurement": ["procurement"],
    "Vendor Management": ["vendor management", "vendor relations"],
    "Operations Management": ["operations management"],
    "Six Sigma": ["six sigma"],
    "Lean Methodology": ["lean methodology", "lean manufacturing", "lean six sigma"],
    "Communication Skills": ["communication skills", "written communication", "verbal communication"],
    "Team Leadership": ["team leadership", "people management", "team management"],
    "Mentoring": ["mentoring", "mentorship"],
}

RELATED_SKILLS: dict[str, set[str]] = {
    "LangGraph": {"LangChain", "LLMs"},
    "LangChain": {"LangGraph", "RAG", "LLMs"},
    "RAG": {"PostgreSQL", "LangChain", "LLMs", "Vector Databases", "Embeddings"},
    "PostgreSQL": {"SQL"},
    "SQL": {"PostgreSQL", "MariaDB", "SQL Server"},
    "FastAPI": {"Python", "REST APIs", "Django", "Flask"},
    "Next.js": {"React", "TypeScript"},
    "React": {"Next.js", "TypeScript", "JavaScript", "React Native"},
    "React Native": {"React", "JavaScript", "TypeScript"},
    "TypeScript": {"JavaScript", "Node.js"},
    "JavaScript": {"TypeScript"},
    "Kubernetes": {"Docker"},
    "AWS": {"GCP", "Azure"},
    "GCP": {"AWS", "Azure"},
    "Azure": {"AWS", "GCP"},
    "Vue.js": {"JavaScript", "TypeScript", "React"},
    "Angular": {"TypeScript", "JavaScript"},
    "Django": {"Python", "Flask", "FastAPI"},
    "Flask": {"Python", "Django", "FastAPI"},
    "Spring Boot": {"Java"},
    "NestJS": {"Node.js", "TypeScript"},
    ".NET": {"C#"},
    "C#": {".NET"},
    "Dart": {"JavaScript"},
    "Android Development": {"Kotlin", "Java"},
    "iOS Development": {"Swift"},
    "MongoDB": {"SQL", "DynamoDB", "Firestore"},
    "DynamoDB": {"MongoDB", "AWS"},
    "Firestore": {"GCP", "MongoDB"},
    "Apache Kafka": {"RabbitMQ"},
    "RabbitMQ": {"Apache Kafka", "Celery"},
    "Terraform": {"Infrastructure as Code", "Ansible"},
    "Ansible": {"Terraform", "Linux"},
    "Jenkins": {"CI/CD"},
    "CI/CD": {"Jenkins", "GitHub", "GitLab"},
    "Prometheus": {"Grafana", "Observability"},
    "Grafana": {"Prometheus", "Observability"},
    "Machine Learning": {"Deep Learning", "Scikit-learn", "Statistics", "Python"},
    "Deep Learning": {"Machine Learning", "PyTorch", "TensorFlow"},
    "PyTorch": {"TensorFlow", "Deep Learning"},
    "TensorFlow": {"PyTorch", "Deep Learning"},
    "NLP": {"LLMs", "Machine Learning"},
    "LLMs": {"Generative AI", "NLP", "LangChain"},
    "Generative AI": {"LLMs", "Prompt Engineering"},
    "Data Engineering": {"ETL", "Data Pipelines", "Apache Spark", "Airflow"},
    "ETL": {"Data Pipelines", "Data Engineering", "dbt"},
    "Data Pipelines": {"ETL", "Airflow", "Data Engineering"},
    "Airflow": {"Data Pipelines", "ETL"},
    "dbt": {"ETL", "SQL", "Data Warehousing"},
    "Snowflake": {"Data Warehousing", "BigQuery", "SQL"},
    "BigQuery": {"Snowflake", "Data Warehousing", "SQL", "GCP"},
    "Tableau": {"Power BI", "Data Visualization", "Business Intelligence"},
    "Power BI": {"Tableau", "Data Visualization", "Microsoft Excel"},
    "Data Analysis": {"Microsoft Excel", "SQL", "Pandas", "Statistics"},
    "Pandas": {"Python", "NumPy", "Data Analysis"},
    "A/B Testing": {"Statistics", "Product Analytics", "Google Analytics"},
    "Product Management": {"Product Strategy", "Roadmapping", "User Research"},
    "UX Design": {"UI Design", "UX Research", "Figma"},
    "UI Design": {"UX Design", "Figma", "Visual Design"},
    "Figma": {"UI Design", "UX Design", "Adobe XD", "Sketch"},
    "Adobe Photoshop": {"Adobe Illustrator", "Graphic Design"},
    "SEO": {"SEM", "Content Marketing", "Google Analytics"},
    "SEM": {"SEO", "Google Ads", "Pay-Per-Click"},
    "Google Ads": {"Meta Ads", "Pay-Per-Click", "SEM"},
    "Meta Ads": {"Google Ads", "Social Media Marketing"},
    "CRM": {"Salesforce", "HubSpot"},
    "Salesforce": {"CRM", "HubSpot"},
    "HubSpot": {"CRM", "Salesforce", "Marketing Automation"},
    "Lead Generation": {"Cold Calling", "Business Development", "Demand Generation"},
    "Customer Support": {"Technical Support", "Zendesk", "Freshdesk", "Intercom"},
    "Technical Support": {"Customer Support", "Help Desk", "Troubleshooting"},
    "Zendesk": {"Freshdesk", "Intercom", "Customer Support"},
    "Financial Modeling": {"Microsoft Excel", "Financial Analysis", "Valuation"},
    "Accounting": {"Bookkeeping", "QuickBooks", "Tally", "Financial Reporting"},
    "QuickBooks": {"Accounting", "Bookkeeping", "Tally"},
    "Recruitment": {"Candidate Sourcing", "Applicant Tracking Systems", "Human Resources"},
    "Human Resources": {"Recruitment", "Employee Relations", "HRIS", "Workday"},
    "HRIS": {"Workday", "BambooHR", "Human Resources"},
    "Workday": {"HRIS", "BambooHR"},
    "Supply Chain Management": {"Logistics", "Inventory Management", "Procurement"},
    "Logistics": {"Supply Chain Management", "Inventory Management"},
    "Automation Testing": {"Selenium", "Cypress", "Playwright", "Testing"},
    "Selenium": {"Automation Testing", "Cypress", "Playwright"},
    "Quality Assurance": {"Manual Testing", "Automation Testing", "Testing"},
    "Cybersecurity": {"Network Security", "Penetration Testing", "Compliance"},
}

_ALIAS_MAP: dict[str, str] = {
    alias: canonical
    for canonical, aliases in SKILL_ALIASES.items()
    for alias in aliases
}
_ALIAS_MAP.update({canonical.lower(): canonical for canonical in SKILL_ALIASES})

# Two-character terms distinctive enough to scan from prose. "go"/"ts" are
# excluded: "go" is a common verb and "ts" is too ambiguous in free text.
_SAFE_TWO_CHAR = {"ml", "js", "qa", "c#"}
# Canonical names that are ordinary English words: only their qualified
# aliases above are scanned from prose (normalize_skill still resolves
# the bare name when it appears in a structured skill list).
_AMBIGUOUS_BARE_TERMS = {"swift", "sketch", "tally", "dart", "svelte", "workday"}
_SCAN_TERMS = sorted(
    (
        term
        for term in _ALIAS_MAP
        if (len(term) > 2 or term in _SAFE_TWO_CHAR)
        and term not in _AMBIGUOUS_BARE_TERMS
    ),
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
