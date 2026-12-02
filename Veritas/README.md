# Veritas

**Does your AI-generated code actually do what you asked for?**

Veritas lets you paste a requirement and the code you received from an AI chatbot, then tells you: does it match what you asked, are there security issues, and is anything incomplete or stubbed out.

---

## Setup

### 1. Get a Groq API key

Create a free account at [console.groq.com](https://console.groq.com) and generate an API key.

### 2. Configure the backend

```bash
cd backend
cp .env.example .env
```

Open `.env` and replace `your_groq_api_key_here` with your actual key.

---

## Running Veritas

Both servers must be running at the same time. Open two terminals.

### Terminal 1 — Backend

```bash
cd backend
python -m venv venv

# Windows
venv\Scripts\activate
# macOS / Linux
source venv/bin/activate

pip install -r requirements.txt
python main.py
```

Backend runs at **http://localhost:8420**

### Terminal 2 — Frontend

```bash
cd frontend
npm install
npm run dev
```

Frontend dev server runs at **http://localhost:5173** and proxies `/api` requests to the backend automatically.

---

## How it works

1. Paste what you originally asked the AI chatbot for
2. Paste the code you received
3. Click **Verify Code**
4. Get back a structured report covering:
   - **Requirement match** — which parts of your request were implemented, partially done, or missed
   - **Safety check** — hardcoded credentials, SQL injection, XSS, and other security issues
   - **Completeness check** — stub functions, TODO placeholders, missing error handling

Powered by Groq. The model is set by `GROQ_MODEL` in `backend/.env` (default `openai/gpt-oss-120b`; Groq retired `llama-3.3-70b-versatile` for free/developer accounts on 2026-08-16). If Groq retires a model, change `GROQ_MODEL`; no code change is needed. Current models: https://console.groq.com/docs/models
