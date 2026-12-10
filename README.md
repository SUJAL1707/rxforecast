# RxForecast

RxForecast forecasts pharmacy sales for eight ATC drug categories and shows how each model
does against a seasonal-naive baseline on held-out data. It uses the Kaggle
[Pharma sales data](https://www.kaggle.com/datasets/milanzdravkovic/pharma-sales-data) dataset.

## Layout

| Folder       | What it holds                                                          |
| ------------ | ---------------------------------------------------------------------- |
| `api/`       | FastAPI service: series, forecasts (SARIMA, ETS, Prophet, LSTM via ONNX Runtime), backtest benchmark, CSV upload |
| `web/`       | React + Vite + TypeScript frontend                                     |
| `notebooks/` | Training notebooks for Prophet and the LSTM                            |
| `data/`      | The four Kaggle CSVs (hourly, daily, weekly, monthly)                  |

## Run locally

API (Python 3.11):

```bash
cd api
pip install -r requirements.txt
cp .env.example .env   # set ALLOWED_ORIGINS=http://localhost:5173
uvicorn app.main:app --port 8000
```

Web (Node 18+):

```bash
cd web
npm install
cp .env.example .env.local   # set VITE_API_URL=http://localhost:8000
npm run dev
```

Every setting is read from environment variables. See `api/.env.example` and `web/.env.example`.
