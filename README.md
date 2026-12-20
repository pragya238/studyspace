# StudySpace

[Open StudySpace](https://web-production-a7b08490.up.railway.app/) · [Run locally](#development) · [Run tests](#checks)

Turn lecture material into an editable notebook, practise a topic, and come back to the questions you missed. StudySpace stores coursework by account and runs optional AI generation in the browser.

![Example notebook with personal sticky notes and a worked example](docs/notebook.png)

## Try a study session

1. Create a course. Upload a PDF, DOCX, PPTX, Markdown or text file, paste an excerpt, or import a public HTTPS page.
2. Choose **Create my notes**. Quick notes group neighbouring passages from the same material, clean slide headers and preserve source references. These are extracts. Open supporting sources to check the original text.
3. Select text in a topic or its supporting source and choose **Save selection to sticky**. Add your own explanation and choose a paper colour. Stickies belong to the course and survive regrouping. Full account exports include them.
4. For a deeper explanation, enable browser AI. Expand a single topic or run through the remaining drafts. Watch the preview and keep the tab open. Each completed topic saves separately. You can stop and resume from the remaining drafts.
5. Choose MCQs, written responses or both after a topic. A final test covers every topic. Review explanations, model answers and marking points after submission.

For older notebooks, **Regroup quick notes** replaces drafts still marked Quick notes. Export first if you edited those drafts. Regrouping assigns new topic IDs, so earlier attempts remain in history but may no longer match the new topics.

## Review what needs work

![Revision plan with a revealed recall card](docs/revision.png)

**Practice & results** uses the 40 most recent attempts across the account, filtered to the current course and matching topics. Each submitted set supplies one average per topic, excluding pending grades. A score below 50% suggests recall, below 90% suggests understanding, and 90% or higher suggests application. You can change the difficulty before generating a set.

Consecutive scores of at least 90% schedule reviews after 1, 3, 7, 14 and then 30 days. A lower score makes the topic due immediately. Recall cards reveal saved solutions without running AI. Only submitted practice updates the schedule. Screenshots use fictional sample data.

## Architecture

```mermaid
flowchart LR
    A[React notebook] -->|Same origin| B[Node proxy]
    B --> C[FastAPI]
    C --> D[(SQLite volume)]
    A <-->|Local inference| E[WebLLM worker]
    E --> F[WebGPU]
```

The backend extracts text and stores course data. The browser builds outlines and sends generated work back to the API for validation and storage. Model inference stays on the device. Uploaded files and saved work still travel to the server.

## No paid AI service

Generation uses WebLLM and Qwen 3.5 4B directly in a browser worker. It requires WebGPU, roughly 3 GB of cached model downloads, and about 5 GB of available graphics memory. A compatible desktop Chrome/Edge browser is recommended. A device without WebGPU can still access saved material, notes and completed tests. No cloud AI API, API key, automatic paid fallback, or billing upgrade exists in the app.

Railway hosting is separate. Keep the workspace on Trial/Free. The app cannot enforce a hosting cost cap. Check the workspace billing limits before deploying. Do not upgrade to a paid plan if zero charges are required. Download account data from Profile before trial expiry; provider retention policies still apply.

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
node --test frontend/study.test.js
npm --prefix frontend run build
```

Tests cover slide extraction, source grouping, revision scheduling, sticky notes, sign-in/logout, ownership isolation, source revision invalidation, question validation, server-side MCQ grading, written feedback, profile persistence, unclaimed legacy data, SSRF rejection, file limits and exports. The old `evaluate_retrieval.py` benchmark targets the retired anonymous retrieval API and is not used by version 2.
