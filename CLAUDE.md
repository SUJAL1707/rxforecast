# RxForecast

RxForecast is a pharma sales forecasting app being rebuilt as a portfolio project, hosted on free tiers.
It uses the Kaggle "Pharma sales data" dataset (sales per ATC drug category).

## Target architecture

```
/api        Python FastAPI service. Replaces both backend/ (Express) and ml-services/ (Flask).
/web        React + Vite + TypeScript frontend. Replaces frontend/.
/notebooks  Training and evaluation notebooks (Prophet, LSTM).
/data       The four Kaggle CSVs: salesdaily, salesweekly, saleshourly, salesmonthly.
```

The legacy folders `backend/`, `frontend/` and `ml-services/` stay until their replacements
exist. Delete each one only after its replacement works.

## Rules

1. **No hardcoded or fake metrics anywhere.** Every accuracy figure, error metric or chart value
   is computed from real data and real model output. No placeholder numbers in the API, the UI,
   the notebooks or the README.
2. **No silent fallbacks.** A model that fails to load or predict returns a clear error (an
   explicit HTTP error with a message). It never substitutes dummy, cached or random results.
3. **All URLs and ports come from env vars.** No hardcoded hosts, ports or API base URLs in code.
   Document every variable in a `.env.example`.
4. **`/api` must run in 512 MB RAM** on Render's free tier. No TensorFlow or Keras in `/api`.
   The LSTM is served through ONNX Runtime.
5. **No file paths built from user input.** Model and data files are chosen from a fixed
   allowlist keyed by validated identifiers, never by joining request strings into a path.
6. **No AI attribution in commits or PRs.** Commit messages and pull request descriptions never
   contain `Co-Authored-By` trailers, "Generated with Claude Code" lines or `Claude-Session`
   trailers. `.claude/settings.json` turns this attribution off.

## Phases

1. **Cleanup.** Restructure the repo, delete dead code, untrack generated files.
2. **ML core.** Rework the training and evaluation code. Compute metrics honestly on holdout data.
3. **LSTM to ONNX.** Export the Keras LSTM to ONNX so `/api` can run it without TensorFlow.
4. **API.** Build the FastAPI service in `/api`.
5. **Frontend.** Build the React + Vite + TypeScript app in `/web`.
6. **README, CI, deploy.** Write the README, set up CI, deploy to free hosting.
