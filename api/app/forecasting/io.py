"""Load and validate a pharma sales CSV.

The expected layout is the Kaggle "Pharma sales data" format: a ``datum`` date column plus one
numeric column per ATC drug category. Extra columns (``Year``, ``Month``, ``Hour``,
``Weekday Name``) are allowed and ignored.
"""

from __future__ import annotations

from os import PathLike
from typing import IO, Union

import pandas as pd

DATE_COLUMN = "datum"
PRODUCTS: tuple[str, ...] = ("M01AB", "M01AE", "N02BA", "N02BE", "N05B", "N05C", "R03", "R06")

# Tried in order. The first format that parses a value wins for that value.
DATE_FORMATS: tuple[str, ...] = (
    "%m/%d/%Y %H:%M",  # hourly file: 1/2/2014 8:00
    "%m/%d/%Y",  # daily and weekly files: 1/2/2014
    "%Y-%m-%d",  # monthly file: 2014-01-31
    "%Y-%m-%d %H:%M:%S",
)

# How many offending rows to quote in an error message.
_MAX_EXAMPLES = 5

CsvSource = Union[str, PathLike, IO[str], IO[bytes]]


class DataValidationError(ValueError):
    """The CSV does not match the expected layout. The message says exactly what is wrong."""


def _examples(rows: pd.Series) -> str:
    """Format offending values as 'row N: value' (N = 1-based data row, header not counted)."""
    shown = [f"row {int(i) + 1}: {v!r}" for i, v in rows.head(_MAX_EXAMPLES).items()]
    more = len(rows) - len(shown)
    return ", ".join(shown) + (f" (and {more} more)" if more > 0 else "")


def parse_dates(values: pd.Series) -> pd.Series:
    """Parse date strings that may mix M/D/YYYY, M/D/YYYY H:MM and ISO formats.

    Raises DataValidationError listing values that match none of DATE_FORMATS.
    """
    text = values.astype("string").str.strip()
    parsed = pd.Series(pd.NaT, index=values.index, dtype="datetime64[ns]")
    for fmt in DATE_FORMATS:
        todo = parsed.isna() & text.notna()
        if not todo.any():
            break
        parsed[todo] = pd.to_datetime(text[todo], format=fmt, errors="coerce")
    bad = parsed.isna() & text.notna()
    if bad.any():
        raise DataValidationError(
            f"Column '{DATE_COLUMN}' has {int(bad.sum())} value(s) that are not valid dates. "
            f"Expected M/D/YYYY, M/D/YYYY H:MM or YYYY-MM-DD. Offending values: "
            f"{_examples(text[bad])}"
        )
    return parsed


def validate_sales_frame(raw: pd.DataFrame) -> pd.DataFrame:
    """Validate a raw frame and return a clean one.

    Returns a DataFrame indexed by a sorted, unique DatetimeIndex named ``datum`` with exactly the
    columns in PRODUCTS, as float64.
    """
    raw = raw.rename(columns=lambda c: str(c).strip())

    missing = [c for c in (DATE_COLUMN, *PRODUCTS) if c not in raw.columns]
    if missing:
        raise DataValidationError(
            f"Missing required column(s): {', '.join(missing)}. "
            f"Required: {DATE_COLUMN}, {', '.join(PRODUCTS)}. "
            f"Found: {', '.join(map(str, raw.columns)) or '(none)'}."
        )

    frame = raw[[DATE_COLUMN, *PRODUCTS]].copy()
    # Treat whitespace-only cells as empty.
    frame = frame.apply(lambda col: col.mask(col.astype("string").str.strip() == ""))

    # Drop rows where every required cell is empty (e.g. trailing blank lines).
    frame = frame.dropna(how="all")
    if frame.empty:
        raise DataValidationError("The file has no data rows.")

    no_date = frame[DATE_COLUMN].isna()
    if no_date.any():
        rows = ", ".join(str(int(i) + 1) for i in frame.index[no_date][:_MAX_EXAMPLES])
        raise DataValidationError(
            f"{int(no_date.sum())} row(s) have values but an empty '{DATE_COLUMN}' (row(s) {rows})."
        )

    frame[DATE_COLUMN] = parse_dates(frame[DATE_COLUMN])

    problems: list[str] = []
    for col in PRODUCTS:
        numeric = pd.to_numeric(frame[col], errors="coerce")
        empty = frame[col].isna()
        not_numeric = numeric.isna() & ~empty
        if not_numeric.any():
            problems.append(
                f"column '{col}' has non-numeric value(s): {_examples(frame.loc[not_numeric, col])}"
            )
        if empty.any():
            rows = ", ".join(str(int(i) + 1) for i in frame.index[empty][:_MAX_EXAMPLES])
            problems.append(f"column '{col}' has {int(empty.sum())} empty cell(s) (row(s) {rows})")
        frame[col] = numeric.astype("float64")
    if problems:
        raise DataValidationError("Invalid values: " + "; ".join(problems) + ".")

    dupes = frame[DATE_COLUMN].duplicated(keep=False)
    if dupes.any():
        raise DataValidationError(
            f"Duplicate dates in '{DATE_COLUMN}': "
            f"{_examples(frame.loc[dupes, DATE_COLUMN].astype(str))}"
        )

    frame = frame.sort_values(DATE_COLUMN).set_index(DATE_COLUMN)
    frame.index.name = DATE_COLUMN
    return frame


def load_sales_csv(source: CsvSource) -> pd.DataFrame:
    """Read a CSV from a path or file-like object and validate it (see validate_sales_frame)."""
    try:
        raw = pd.read_csv(source, dtype=str, skip_blank_lines=True)
    except pd.errors.EmptyDataError as exc:
        raise DataValidationError("The file is empty.") from exc
    except pd.errors.ParserError as exc:
        raise DataValidationError(f"The file is not a valid CSV: {exc}") from exc
    except UnicodeDecodeError as exc:
        raise DataValidationError("The file is not UTF-8 text.") from exc
    return validate_sales_frame(raw)
