"""
Technology alias table for spec_coverage_report.

Each entry maps a technology to the evidence that proves a project uses it. The coverage
checker (spec_intelligence.check_tech) looks for this evidence in dependency manifests,
config files and import statements, and only scans source text for the URL / text patterns
listed here. A technology that is not in this table falls back to word-boundary matching
and is reported as "unverified" instead of "missing".

Keys of an entry (all optional except names):
  names       spellings a spec may use for it ("PostgreSQL 15" matches "postgresql" after the
              version is stripped). The dict key is always a name too.
  py          Python distribution names (requirements*.txt, pyproject.toml, setup.py).
              Compared after PEP 503 normalisation, so psycopg2_binary == psycopg2-binary.
  npm         package.json dependency names (dependencies, devDependencies, peer/optional).
  py_imports  top-level Python module names (import x / from x import y).
  js_imports  JS/TS module specifiers (import ... from 'x', require('x')); scoped names whole.
  files       file names whose presence anywhere in the project proves it (case-insensitive;
              a trailing '*' matches a prefix, e.g. "dockerfile*" matches Dockerfile.dev).
  extensions  source file extensions whose presence proves it (".py" for Python).
  patterns    regexes searched in source and config text (case-insensitive). Use these for
              URL schemes and other strings that cannot appear by accident.

To add a technology, add an entry here; no code changes are needed. tests/test_coverage.py
covers the matching rules.
"""
from __future__ import annotations

TECH_ALIASES: dict[str, dict[str, list[str]]] = {
    # --- Languages / runtimes -------------------------------------------------------------
    "python": {
        "names": ["python", "python3", "cpython"],
        "files": ["requirements.txt", "pyproject.toml", "setup.py", "setup.cfg", "pipfile"],
        "extensions": [".py"],
    },
    "javascript": {
        "names": ["javascript", "js", "ecmascript"],
        "files": ["package.json"],
        "extensions": [".js", ".jsx", ".mjs", ".cjs"],
    },
    "typescript": {
        "names": ["typescript", "ts"],
        "npm": ["typescript"],
        "files": ["tsconfig.json"],
        "extensions": [".ts", ".tsx"],
    },
    "node.js": {
        "names": ["node.js", "node", "nodejs"],
        "files": ["package.json", ".nvmrc", ".node-version"],
    },
    "go": {
        "names": ["go", "golang"],
        "files": ["go.mod"],
        "extensions": [".go"],
    },
    "rust": {
        "names": ["rust"],
        "files": ["cargo.toml"],
        "extensions": [".rs"],
    },
    "java": {
        "names": ["java"],
        "files": ["pom.xml", "build.gradle", "build.gradle.kts"],
        "extensions": [".java"],
    },

    # --- Python web / frameworks ----------------------------------------------------------
    "fastapi": {
        "names": ["fastapi"],
        "py": ["fastapi"],
        "py_imports": ["fastapi"],
    },
    "flask": {
        "names": ["flask"],
        "py": ["flask"],
        "py_imports": ["flask"],
    },
    "django": {
        "names": ["django"],
        "py": ["django"],
        "py_imports": ["django"],
        "files": ["manage.py"],
    },
    "fastmcp": {
        "names": ["fastmcp"],
        "py": ["fastmcp"],
        "py_imports": ["fastmcp"],
    },
    "mcp": {
        "names": ["mcp", "model context protocol", "mcp sdk"],
        "py": ["mcp", "fastmcp"],
        "npm": ["@modelcontextprotocol/sdk"],
        "py_imports": ["mcp", "fastmcp"],
        "js_imports": ["@modelcontextprotocol/sdk"],
    },
    "uvicorn": {
        "names": ["uvicorn"],
        "py": ["uvicorn"],
        "py_imports": ["uvicorn"],
    },
    "pydantic": {
        "names": ["pydantic"],
        "py": ["pydantic"],
        "py_imports": ["pydantic"],
    },
    "streamlit": {
        "names": ["streamlit"],
        "py": ["streamlit"],
        "py_imports": ["streamlit"],
    },
    "celery": {
        "names": ["celery"],
        "py": ["celery"],
        "py_imports": ["celery"],
    },
    "websockets": {
        "names": ["websockets", "websocket"],
        "py": ["websockets", "websocket-client"],
        "npm": ["ws", "socket.io", "socket.io-client"],
        "py_imports": ["websockets", "websocket"],
        "js_imports": ["ws", "socket.io", "socket.io-client"],
        "patterns": [r"\bwss?://"],
    },
    "requests": {
        "names": ["requests"],
        "py": ["requests"],
        "py_imports": ["requests"],
    },
    "httpx": {
        "names": ["httpx"],
        "py": ["httpx"],
        "py_imports": ["httpx"],
    },
    "pyyaml": {
        "names": ["pyyaml", "yaml"],
        "py": ["pyyaml"],
        "npm": ["yaml", "js-yaml"],
        "py_imports": ["yaml"],
    },
    "watchdog": {
        "names": ["watchdog"],
        "py": ["watchdog"],
        "py_imports": ["watchdog"],
    },
    "reportlab": {
        "names": ["reportlab"],
        "py": ["reportlab"],
        "py_imports": ["reportlab"],
    },
    "pytest": {
        "names": ["pytest"],
        "py": ["pytest"],
        "py_imports": ["pytest"],
        "files": ["pytest.ini", "conftest.py"],
    },

    # --- Data / ML ------------------------------------------------------------------------
    "numpy": {"names": ["numpy"], "py": ["numpy"], "py_imports": ["numpy"]},
    "pandas": {"names": ["pandas"], "py": ["pandas"], "py_imports": ["pandas"]},
    "pytorch": {
        "names": ["pytorch", "torch"],
        "py": ["torch", "torchvision"],
        "py_imports": ["torch"],
    },
    "tensorflow": {
        "names": ["tensorflow", "tf"],
        "py": ["tensorflow", "tensorflow-cpu", "tensorflow-gpu"],
        "py_imports": ["tensorflow"],
    },
    "scikit-learn": {
        "names": ["scikit-learn", "sklearn", "scikit learn"],
        "py": ["scikit-learn"],
        "py_imports": ["sklearn"],
    },

    # --- AI providers ---------------------------------------------------------------------
    "groq": {"names": ["groq"], "py": ["groq"], "npm": ["groq-sdk"], "py_imports": ["groq"], "js_imports": ["groq-sdk"]},
    "openai": {"names": ["openai"], "py": ["openai"], "npm": ["openai"], "py_imports": ["openai"], "js_imports": ["openai"]},
    "anthropic": {
        "names": ["anthropic", "claude api"],
        "py": ["anthropic"],
        "npm": ["@anthropic-ai/sdk"],
        "py_imports": ["anthropic"],
        "js_imports": ["@anthropic-ai/sdk"],
    },

    # --- Databases / ORMs -----------------------------------------------------------------
    "postgresql": {
        "names": ["postgresql", "postgres", "postgre sql"],
        "py": ["psycopg", "psycopg-binary", "psycopg2", "psycopg2-binary", "asyncpg", "pg8000"],
        "npm": ["pg", "postgres", "pg-promise"],
        "py_imports": ["psycopg", "psycopg2", "asyncpg", "pg8000"],
        "js_imports": ["pg", "postgres", "pg-promise"],
        "patterns": [r"\bpostgres(?:ql)?(?:\+\w+)?://"],
    },
    "mysql": {
        "names": ["mysql", "mariadb"],
        "py": ["mysqlclient", "pymysql", "mysql-connector-python", "aiomysql"],
        "npm": ["mysql", "mysql2"],
        "py_imports": ["MySQLdb", "pymysql", "mysql", "aiomysql"],
        "js_imports": ["mysql", "mysql2"],
        "patterns": [r"\bmysql(?:\+\w+)?://", r"\bmariadb://"],
    },
    "sqlite": {
        "names": ["sqlite", "sqlite3"],
        "npm": ["sqlite3", "better-sqlite3", "sqlite"],
        "py_imports": ["sqlite3", "aiosqlite"],
        "js_imports": ["sqlite3", "better-sqlite3", "sqlite"],
        "patterns": [r"\bsqlite(?:\+\w+)?://"],
    },
    "mongodb": {
        "names": ["mongodb", "mongo"],
        "py": ["pymongo", "motor", "mongoengine", "beanie"],
        "npm": ["mongodb", "mongoose"],
        "py_imports": ["pymongo", "motor", "mongoengine", "beanie"],
        "js_imports": ["mongodb", "mongoose"],
        "patterns": [r"\bmongodb(?:\+srv)?://"],
    },
    "redis": {
        "names": ["redis"],
        "py": ["redis", "aioredis"],
        "npm": ["redis", "ioredis"],
        "py_imports": ["redis", "aioredis"],
        "js_imports": ["redis", "ioredis"],
        "patterns": [r"\brediss?://"],
    },
    "sqlalchemy": {
        "names": ["sqlalchemy"],
        "py": ["sqlalchemy", "sqlmodel"],
        "py_imports": ["sqlalchemy", "sqlmodel"],
    },
    "prisma": {
        "names": ["prisma"],
        "npm": ["prisma", "@prisma/client"],
        "js_imports": ["@prisma/client"],
        "files": ["schema.prisma"],
    },

    # --- Frontend -------------------------------------------------------------------------
    "react": {
        "names": ["react", "react.js", "reactjs"],
        "npm": ["react"],
        "js_imports": ["react"],
    },
    "vue": {
        "names": ["vue", "vue.js", "vuejs"],
        "npm": ["vue"],
        "js_imports": ["vue"],
        "extensions": [".vue"],
    },
    "angular": {
        "names": ["angular"],
        "npm": ["@angular/core"],
        "js_imports": ["@angular/core"],
        "files": ["angular.json"],
    },
    "svelte": {
        "names": ["svelte", "sveltekit"],
        "npm": ["svelte", "@sveltejs/kit"],
        "extensions": [".svelte"],
    },
    "next.js": {
        "names": ["next.js", "nextjs", "next"],
        "npm": ["next"],
        "files": ["next.config.js", "next.config.mjs", "next.config.ts"],
    },
    "vite": {
        "names": ["vite", "vitejs"],
        "npm": ["vite"],
        "files": ["vite.config.js", "vite.config.ts", "vite.config.mjs"],
    },
    "webpack": {
        "names": ["webpack"],
        "npm": ["webpack"],
        "files": ["webpack.config.js", "webpack.config.ts"],
    },
    "tailwind css": {
        "names": ["tailwind css", "tailwind", "tailwindcss"],
        "npm": ["tailwindcss"],
        "files": ["tailwind.config.js", "tailwind.config.ts", "tailwind.config.cjs", "tailwind.config.mjs"],
    },
    "electron": {
        "names": ["electron"],
        "npm": ["electron"],
        "js_imports": ["electron"],
    },

    # --- Node backend ---------------------------------------------------------------------
    "express": {
        "names": ["express", "express.js", "expressjs"],
        "npm": ["express"],
        "js_imports": ["express"],
    },
    "graphql": {
        "names": ["graphql"],
        "py": ["graphene", "strawberry-graphql", "ariadne"],
        "npm": ["graphql", "@apollo/server", "apollo-server"],
        "py_imports": ["graphene", "strawberry", "ariadne"],
        "js_imports": ["graphql", "@apollo/server", "apollo-server"],
        "extensions": [".graphql", ".gql"],
    },
    "jest": {"names": ["jest"], "npm": ["jest"], "files": ["jest.config.js", "jest.config.ts"]},
    "vitest": {"names": ["vitest"], "npm": ["vitest"], "files": ["vitest.config.ts", "vitest.config.js"]},
    "playwright": {
        "names": ["playwright"],
        "py": ["playwright", "pytest-playwright"],
        "npm": ["playwright", "@playwright/test"],
        "files": ["playwright.config.ts", "playwright.config.js"],
    },

    # --- Infrastructure -------------------------------------------------------------------
    "docker": {
        "names": ["docker"],
        "files": ["dockerfile*", ".dockerignore", "docker-compose.yml", "docker-compose.yaml",
                  "compose.yml", "compose.yaml"],
    },
    "docker-compose": {
        "names": ["docker-compose", "docker compose", "compose"],
        "files": ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml",
                  "docker-compose.*.yml", "docker-compose.*.yaml"],
    },
    "kubernetes": {
        "names": ["kubernetes", "k8s"],
        "files": ["chart.yaml", "kustomization.yaml", "skaffold.yaml"],
        "patterns": [r"^kind:\s*(?:Deployment|StatefulSet|DaemonSet|Ingress)\b"],
    },
    "terraform": {
        "names": ["terraform"],
        "extensions": [".tf"],
    },
    "github actions": {
        "names": ["github actions", "gh actions"],
        "files": [".github/workflows/*"],
    },
    "aws": {
        "names": ["aws", "amazon web services"],
        "py": ["boto3", "botocore", "aws-cdk-lib"],
        "npm": ["aws-sdk", "@aws-sdk/client-s3", "aws-cdk-lib"],
        "py_imports": ["boto3", "botocore"],
        "patterns": [r"\bs3://"],
    },
}
