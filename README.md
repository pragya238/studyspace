# StudySpace

A private, notes-first study workspace. Import PDF, DOCX, PPTX, Markdown, plain text, pasted artifacts, or public HTTPS pages; build an editable notebook; choose MCQ, written, or mixed questions after each topic; and take a final test covering every notebook topic. Results include correct/incorrect/partial/skipped outcomes, model answers, marking points and explanations.

## No paid AI service

Generation uses WebLLM and Qwen 2.5 3B directly in a browser worker. It requires WebGPU, roughly 2 GB of cached model downloads, and about 3 GB of available graphics memory. A compatible desktop Chrome/Edge browser is recommended. A device without WebGPU can still access saved material, notes and completed tests. No cloud AI API, API key, automatic paid fallback, or billing upgrade exists in the app.

Railway hosting is separate. Keep its workspace on Trial/Free: the provider stops services when the allowance expires or is exhausted. Do not upgrade to a paid plan if zero charges are required. Idle sleeping is enabled for both services. Download account data from Profile before trial expiry; provider retention policies still apply.

## Development

Use Python 3.10+ and Node 22+.

```sh
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
cd backend
../.venv/bin/uvicorn app:app --port 8000
```

In another terminal:

```sh
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173. The development proxy and production Node server make API requests same-origin so HttpOnly account cookies work reliably.

Production frontend: `npm ci && npm run build`, then `npm start`. Set `API_UPSTREAM` to the backend's private or HTTPS URL. Backend: `uvicorn app:app --host 0.0.0.0 --port $PORT`. Set `STUDYSPACE_DB` to the mounted volume path, `PUBLIC_ORIGIN` to the exact frontend origin, and `COOKIE_SECURE=true` in HTTPS production.

## Privacy and migration

Passwords are scrypt-hashed. Sessions are opaque, hashed in SQLite, HttpOnly and SameSite=Lax. Every course/material/notebook/practice/attempt/export route enforces account ownership. MCQ answers stay on the server until submission and are scored there. Written assessment is an explicitly labelled practice estimate generated in the student's browser, not a trusted examination grade.

Schema migration adds `owner_id` without deleting original data. Legacy unowned courses remain inaccessible to new signups. The deployment owner can set `LEGACY_CLAIM_HASH` to a SHA-256 hash of a securely generated restore code and privately give the code to the original owner. Profile → Restore the original workspace claims those courses once in a database transaction. The first signup is never automatically awarded old data. Legacy retrieval-era practice history is retained in its original tables; new attempts use the new review format.

Imported links are restricted to public HTTPS endpoints. DNS results are checked and the approved IP is pinned to the TLS socket; redirects are checked again. Files and extracted text are bounded; scanned image documents need OCR before import. Inaccessible artifacts should be exported or pasted. Generated notes distinguish explanatory background from original source facts. Verify AI output against your course; there are no template fallback questions.

A notebook saves each source section as it completes, supports pause/resume, and tracks source revisions. Adding/removing a material requires updating notes before generating further questions. The final test includes every note topic. Existing saved tests remain available as historical artifacts.

## Checks

```sh
.venv/bin/pip install pytest
.venv/bin/pytest backend/test_app.py -q
npm --prefix frontend run build
```

Tests cover sign-in/logout, ownership isolation, source revision invalidation, question validation, server-side MCQ grading, written feedback, profile persistence, unclaimed legacy data, SSRF rejection, file limits and exports. The old `evaluate_retrieval.py` benchmark targets the retired anonymous retrieval API and is not used by version 2.
