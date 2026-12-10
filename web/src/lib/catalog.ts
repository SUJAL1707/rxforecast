import type { Category, Frequency, ModelName } from "./api";

export interface CategoryMeta {
  code: Category;
  name: string;
  description: string;
  examples: string;
  color: string;
}

/** ATC (Anatomical Therapeutic Chemical) groups in the Kaggle dataset, each with a fixed chart color. */
export const CATEGORIES: CategoryMeta[] = [
  {
    code: "M01AB",
    name: "Acetic acid NSAIDs",
    description: "Anti-inflammatory and antirheumatic products, non-steroids: acetic acid derivatives and related substances.",
    examples: "diclofenac, indometacin",
    color: "var(--series-1)",
  },
  {
    code: "M01AE",
    name: "Propionic acid NSAIDs",
    description: "Anti-inflammatory and antirheumatic products, non-steroids: propionic acid derivatives.",
    examples: "ibuprofen, naproxen, ketoprofen",
    color: "var(--series-2)",
  },
  {
    code: "N02BA",
    name: "Salicylic acid analgesics",
    description: "Other analgesics and antipyretics: salicylic acid and derivatives.",
    examples: "acetylsalicylic acid (aspirin)",
    color: "var(--series-3)",
  },
  {
    code: "N02BE",
    name: "Anilide analgesics",
    description: "Other analgesics and antipyretics: anilides.",
    examples: "paracetamol (acetaminophen)",
    color: "var(--series-4)",
  },
  {
    code: "N05B",
    name: "Anxiolytics",
    description: "Psycholeptics: anxiolytic drugs.",
    examples: "diazepam, alprazolam",
    color: "var(--series-5)",
  },
  {
    code: "N05C",
    name: "Hypnotics and sedatives",
    description: "Psycholeptics: hypnotics and sedatives.",
    examples: "zolpidem, nitrazepam",
    color: "var(--series-6)",
  },
  {
    code: "R03",
    name: "Obstructive airway drugs",
    description: "Drugs for obstructive airway diseases.",
    examples: "salbutamol, budesonide inhalers",
    color: "var(--series-7)",
  },
  {
    code: "R06",
    name: "Antihistamines",
    description: "Antihistamines for systemic use.",
    examples: "loratadine, cetirizine",
    color: "var(--series-8)",
  },
];

export const CATEGORY_BY_CODE = Object.fromEntries(CATEGORIES.map((c) => [c.code, c])) as Record<
  Category,
  CategoryMeta
>;

export interface ModelMeta {
  name: ModelName;
  label: string;
  description: string;
  freqs: Frequency[];
  color: string;
  baseline?: boolean;
}

/** Mirrors MODEL_REGISTRY in /api (which frequencies each model supports). */
export const MODELS: ModelMeta[] = [
  {
    name: "SeasonalNaive",
    label: "Seasonal naive",
    description: "Repeats the value from one season earlier. The baseline every model has to beat.",
    freqs: ["hourly", "daily", "weekly", "monthly"],
    color: "var(--chart-axis)",
    baseline: true,
  },
  {
    name: "ETS",
    label: "ETS",
    description: "Exponential smoothing with trend and seasonality (statsmodels).",
    freqs: ["hourly", "daily", "weekly", "monthly"],
    color: "var(--series-1)",
  },
  {
    name: "SARIMA",
    label: "SARIMA",
    description: "Seasonal ARIMA (statsmodels).",
    freqs: ["hourly", "daily", "weekly", "monthly"],
    color: "var(--series-2)",
  },
  {
    name: "Prophet",
    label: "Prophet",
    description: "Additive trend and seasonality model (Meta Prophet).",
    freqs: ["hourly", "daily", "weekly", "monthly"],
    color: "var(--series-3)",
  },
  {
    name: "LSTM",
    label: "LSTM",
    description: "Recurrent neural network trained on hourly data, served with ONNX Runtime.",
    freqs: ["hourly"],
    color: "var(--series-7)",
  },
];

export const MODEL_BY_NAME = Object.fromEntries(MODELS.map((m) => [m.name, m])) as Record<ModelName, ModelMeta>;

export const SEASON_LENGTH: Record<Frequency, number> = { hourly: 24, daily: 7, weekly: 52, monthly: 12 };
/** Mirrors MAX_HORIZON / DEFAULT_HORIZON in /api/app/forecast_service.py. */
export const MAX_HORIZON: Record<Frequency, number> = { hourly: 336, daily: 180, weekly: 104, monthly: 36 };
export const DEFAULT_HORIZON: Record<Frequency, number> = { hourly: 48, daily: 28, weekly: 13, monthly: 6 };

export const PERIOD_NOUN: Record<Frequency, [string, string]> = {
  hourly: ["hour", "hours"],
  daily: ["day", "days"],
  weekly: ["week", "weeks"],
  monthly: ["month", "months"],
};

export const FREQ_ORDER: Frequency[] = ["hourly", "daily", "weekly", "monthly"];

export const APP_NAME = "RxForecast";

export const LINKS = {
  github: "https://github.com/SUJAL1707",
  portfolio: "https://sujal-portfolio-five-jet.vercel.app",
  kaggle: "https://www.kaggle.com/datasets/milanzdravkovic/pharma-sales-data",
};
