"""Initial proposals, not seeded departments, employee roles or scientific validation."""

from app.domain.hci.blueprint import CATEGORIES, LEVELS

CURRENT_TRACKS = (
    (
        "backend",
        "Backend Development",
        [
            "Django",
            "FastAPI",
            "Node.js / Express",
            "NestJS",
            "ASP.NET Core",
            "Laravel",
            "Spring Boot",
            "Go",
        ],
    ),
    (
        "frontend",
        "Frontend Development",
        ["React", "Next.js", "Angular", "Vue.js", "JavaScript", "TypeScript"],
    ),
    (
        "cloud_devops",
        "AWS / Cloud & DevOps",
        [
            "AWS",
            "Docker",
            "Kubernetes",
            "Terraform",
            "CI/CD",
            "Infrastructure as Code",
            "Cloud Security",
            "Monitoring and Reliability",
        ],
    ),
    (
        "ai_engineering",
        "Artificial Intelligence Engineering",
        [
            "Machine Learning",
            "Large Language Models",
            "RAG",
            "Embeddings",
            "Vector Databases",
            "AI Agents",
            "Model Evaluation",
            "AI Safety and Reliability",
        ],
    ),
    (
        "qa",
        "Software Testing and Quality Assurance",
        ["Playwright", "Cypress", "Selenium", "API Testing", "Performance Testing"],
    ),
    (
        "ui_ux",
        "UI/UX Design",
        ["Interaction Design", "User Research", "Accessibility", "Design Systems"],
    ),
    ("flutter", "Flutter Development", ["Flutter / Dart"]),
    ("react_native", "React Native Development", ["React Native", "Expo"]),
)
FUTURE_TRACKS = (
    ("full_stack", "Full Stack Development"),
    ("data_engineering", "Data Engineering"),
    ("data_analytics", "Data Analytics"),
    ("machine_learning", "Machine Learning Engineering"),
    ("mlops", "MLOps"),
    ("cybersecurity", "Cybersecurity"),
    ("solution_architecture", "Solution Architecture"),
    ("database_administration", "Database Administration"),
    ("technical_business_analysis", "Technical Business Analysis"),
    ("it_support", "IT Support"),
)


def default_catalog() -> dict:
    return {
        "specializations": [
            {
                "id": key,
                "label": label,
                "active": True,
                "stacks": [{"id": stack, "label": stack, "active": True} for stack in stacks],
            }
            for key, label, stacks in CURRENT_TRACKS
        ]
        + [
            {"id": key, "label": label, "active": False, "stacks": []}
            for key, label in FUTURE_TRACKS
        ],
        "blueprints": [
            {
                "id": "default",
                "label": "Standard 60-question technical examination",
                "active": True,
                "question_count": 60,
                "duration_minutes": 60,
                "categories": dict(CATEGORIES),
                "levels": {key: dict(value) for key, value in LEVELS.items()},
            }
        ],
        "scheduling": {
            "timezone": "Europe/London",
            "completion_days": 7,
            "reminder_days": [3, 1],
            "monthly_organisation_day": 10,
            "monthly_development_day": 20,
            "onboarding_modules": ["M1", "M2"],
            "include_optional_wellbeing": False,
        },
    }
